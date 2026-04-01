const app = getApp();

Page({
  data: {
    devices: [],
    isSearching: false,
    isConnected: false
  },

  onLoad() {
    // 每次进入蓝牙页面，强制切断旧连接，确保是全新的开始
    if (app.globalData.connectedDeviceId) {
      wx.closeBLEConnection({ deviceId: app.globalData.connectedDeviceId });
    }
    app.globalData.isConnected = false;
    app.globalData.deviceId = '';

    wx.openBluetoothAdapter({
      success: () => {
        this.startSearch();
      },
      fail: (err) => {
        wx.showModal({ title: '提示', content: '请先开启手机蓝牙', showCancel: false });
      }
    });
  },

  onUnload() {
    // 退出此页面时，只停止搜索，绝不能断开连接或关闭适配器！
    wx.stopBluetoothDevicesDiscovery();
  },

  startSearch() {
    if (this.data.isSearching) return;
    this.setData({ isSearching: true, devices: [] });
    
    wx.startBluetoothDevicesDiscovery({
      allowDuplicatesKey: false,
      success: () => {
        wx.onBluetoothDeviceFound((res) => {
          const newDevices = res.devices.filter(d => d.name || d.localName);
          const currentDevices = this.data.devices;
          newDevices.forEach(device => {
            if (!currentDevices.some(d => d.deviceId === device.deviceId)) {
              currentDevices.push(device);
            }
          });
          // 将含有 BT36 或 DX 的名字排在前面
          currentDevices.sort((a, b) => {
             let nameA = (a.name || a.localName || '').toUpperCase();
             let nameB = (b.name || b.localName || '').toUpperCase();
             let aIsTarget = nameA.includes('BT36') || nameA.includes('DX');
             let bIsTarget = nameB.includes('BT36') || nameB.includes('DX');
             if (aIsTarget && !bIsTarget) return -1;
             if (!aIsTarget && bIsTarget) return 1;
             return 0;
          });
          this.setData({ devices: currentDevices });
        });
      }
    });

    setTimeout(() => {
      this.setData({ isSearching: false });
      wx.stopBluetoothDevicesDiscovery();
    }, 15000);
  },

  connectDevice(e) {
    const deviceId = e.currentTarget.dataset.id;
    wx.stopBluetoothDevicesDiscovery();
    this.setData({ isSearching: false });

    // 全局防卡死定时器
    let safetyTimer = setTimeout(() => {
        wx.hideLoading();
        wx.showToast({ title: '连接超时，请重试', icon: 'none' });
    }, 12000);

    wx.showLoading({ title: '设备配对中...' });

    wx.createBLEConnection({
      deviceId: deviceId,
      timeout: 5000,
      success: () => {
        wx.showLoading({ title: '获取协议中...' });
        
        // DX-BT36-A 必须留出握手缓存时间
        setTimeout(() => { 
           this.getServices(deviceId, safetyTimer);
        }, 1500);
      },
      fail: (err) => {
        clearTimeout(safetyTimer);
        wx.hideLoading();
        wx.showToast({ title: '配对被拒绝', icon: 'none' });
      }
    });
  },

  getServices(deviceId, safetyTimer) {
    wx.getBLEDeviceServices({
      deviceId: deviceId,
      success: (res) => {
        let targetServiceId = '';
        
        // 找透传服务，通常是 FFE0 或 0000FFE0 
        for (let i = 0; i < res.services.length; i++) {
          let uuid = res.services[i].uuid.toUpperCase();
          if (uuid.includes('FFE0') || uuid.includes('FFF0')) {
            targetServiceId = res.services[i].uuid;
            break;
          }
        }
        
        if (!targetServiceId && res.services.length > 0) {
           // 兜底找第一个主服务
           targetServiceId = res.services[0].uuid;
        }

        if (targetServiceId) {
          this.getCharacteristics(deviceId, targetServiceId, safetyTimer);
        } else {
          clearTimeout(safetyTimer);
          wx.hideLoading();
          wx.showToast({ title: '未找到服务', icon: 'none' });
        }
      },
      fail: () => {
        clearTimeout(safetyTimer);
        wx.hideLoading();
        wx.showToast({ title: '服务读取失败', icon: 'none' });
      }
    });
  },

  getCharacteristics(deviceId, serviceId, safetyTimer) {
    wx.getBLEDeviceCharacteristics({
      deviceId: deviceId,
      serviceId: serviceId,
      success: (res) => {
        let notifyId = '';
        let writeId = '';
        let writeType = 'write';

        for(let i=0; i<res.characteristics.length; i++) {
            let props = res.characteristics[i].properties;
            if(props.notify || props.indicate) notifyId = res.characteristics[i].uuid;
            if(props.writeNoResponse) { writeId = res.characteristics[i].uuid; writeType = 'writeNoResponse'; }
            else if(props.write && !writeId) { writeId = res.characteristics[i].uuid; writeType = 'write'; }
        }

        if (writeId) {
          // 保存全局状态
          app.globalData.deviceId = deviceId;
          app.globalData.serviceId = serviceId;
          app.globalData.notifyId = notifyId;
          app.globalData.writeId = writeId;
          app.globalData.writeType = writeType;
          app.globalData.isConnected = true;

          clearTimeout(safetyTimer);
          
          if(notifyId) {
             wx.notifyBLECharacteristicValueChange({
                state: true,
                deviceId: deviceId,
                serviceId: serviceId,
                characteristicId: notifyId,
                success: () => {
                   wx.hideLoading();
                   wx.showToast({ title: '连接成功', icon: 'success' });
                   setTimeout(() => { wx.navigateBack({ delta: 1 }); }, 1500);
                },
                fail: (err) => {
                   wx.hideLoading();
                   wx.showToast({ title: '收发已就绪', icon: 'success' });
                   setTimeout(() => { wx.navigateBack({ delta: 1 }); }, 1500);
                }
             });
          } else {
             wx.hideLoading();
             wx.showToast({ title: '仅发送模式连通', icon: 'success' });
             setTimeout(() => { wx.navigateBack({ delta: 1 }); }, 1500);
          }
        } else {
          clearTimeout(safetyTimer);
          wx.hideLoading();
          wx.showToast({ title: '不支持透传', icon: 'none' });
        }
      },
      fail: () => {
        clearTimeout(safetyTimer);
        wx.hideLoading();
        wx.showToast({ title: '特征获取失败', icon: 'none' });
      }
    });
  }
});