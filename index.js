const app = getApp()
Page({
  data: {
    wavelengths: [1000, 1100, 1200, 1300, 1400, 1500],
    whiteboardData: [0, 0, 0, 0, 0, 0], // 白板基准
    detectionData: [0, 0, 0, 0, 0, 0],  // 物质测试值
    diffData: [0, 0, 0, 0, 0, 0],       // 差值=(白板-测试)
    chartBars: [],                      // 供可视化使用

    isTesting: false,
    testMode: '', // 'whiteboard' | 'detection'
    receivedCount: 0,
    rxBuffer: '',
  },

  onShow() {
    // 每次显示页面更新蓝牙状态
    if (app.globalData.isConnected) {
      this.setupBluetoothListener();
    }
  },

  // 1. 按钮：转到蓝牙连接
  navToBluetooth() {
    wx.navigateTo({ url: '/pages/bluetooth/bluetooth' });
  },

  // 2. 按钮：白板标定
  startCalibration() {
    if (!app.globalData.isConnected) return wx.showToast({title:'请先连接蓝牙', icon:'none'});
    this.setData({ isTesting: true, testMode: 'whiteboard', receivedCount: 0, rxBuffer: '', whiteboardData: [0,0,0,0,0,0] });
    this.sendCommandToSTM32('G');
    wx.showLoading({ title: '白板标定中...', mask: true });
  },

  // 3. 按钮：物质检测
  startDetection() {
    if (!app.globalData.isConnected) return wx.showToast({title:'请先连接蓝牙', icon:'none'});
    this.setData({ isTesting: true, testMode: 'detection', receivedCount: 0, rxBuffer: '', detectionData: [0,0,0,0,0,0] });
    this.sendCommandToSTM32('G');
    wx.showLoading({ title: '物质检测中...', mask: true });
  },

  // 发送指令触发单片机开始一次测试
  sendCommandToSTM32(cmdStr) {
    // Some chips like AC69 requires write properties explicitly
    if (!app.globalData.deviceId || !app.globalData.writeId) return;
    
    let buffer = new ArrayBuffer(cmdStr.length);
    let dataView = new DataView(buffer);
    for (let i = 0; i < cmdStr.length; i++) {
      dataView.setUint8(i, cmdStr.charCodeAt(i));
    }
    
    // AC69 chips usually use writeNoResponse rather than acknowledged write
    wx.writeBLECharacteristicValue({
      deviceId: app.globalData.deviceId,
      serviceId: app.globalData.serviceId,
      characteristicId: app.globalData.writeId,
      value: buffer,
      writeType: app.globalData.writeType || 'write', 
      fail: (err) => {
        wx.hideLoading();
        wx.showToast({ title: '错误:' + err.errCode + ' W:' + (app.globalData.writeId ? 'Y' : 'N'), icon: 'none', duration: 4000 });
        console.error('Write Failed:', err, app.globalData);
      }
    });
  },

  // 配置监听器接收数据
  setupBluetoothListener() {
    wx.onBLECharacteristicValueChange((res) => {
      let str = String.fromCharCode.apply(null, new Uint8Array(res.value));
      let buf = this.data.rxBuffer + str;
      let lines = buf.split('\r\n');
      
      if (lines.length > 1) {
        for (let i = 0; i < lines.length - 1; i++) {
          this.parseSingleData(lines[i]);
        }
        buf = lines[lines.length - 1]; 
      }
      this.setData({ rxBuffer: buf });
    });
  },

  parseSingleData(line) {
    line = line.trim();
    if (!line.includes(':')) return;
    
    let parts = line.split(':');
    let idx = parseInt(parts[0]) - 1; // 转为数组0-5索引
    let val = parseInt(parts[1].trim());

    if (idx >= 0 && idx < 6) {
      if (this.data.testMode === 'whiteboard') {
        let wd = this.data.whiteboardData;
        wd[idx] = val;
        this.setData({ whiteboardData: wd });
      } else if (this.data.testMode === 'detection') {
        let dd = this.data.detectionData;
        dd[idx] = val;
        this.setData({ detectionData: dd });
      }
      
      this.data.receivedCount++;
      // 当收满 6 个数据时，认为一轮扫描结束
      if (this.data.receivedCount >= 6) {
        this.finishTest();
      }
    }
  },

  finishTest() {
    wx.hideLoading();
    this.setData({ isTesting: false, receivedCount: 0 });
    wx.showToast({ title: '测量完成', icon: 'success' });
    
    // 如果是检测完成，计算差值并刷新图表
    if (this.data.testMode === 'detection') {
      this.updateDiffChart();
    }
  },

  updateDiffChart() {
    let diffs = [];
    let wd = this.data.whiteboardData;
    let dd = this.data.detectionData;
    let maxDiff = 0;

    for (let i = 0; i < 6; i++) {
      // 计算R值: 物质检测光强 / 白板基准
      let d = 0;
      if (wd[i] !== 0) {
        d = dd[i] / wd[i];
        d = parseFloat(d.toFixed(4)); // 保留4位小数
      }
      diffs.push(d);
      if (Math.abs(d) > maxDiff) { maxDiff = Math.abs(d); }
    }

    // 生成百分比供Flex柱状图显示
    let bars = diffs.map((d, index) => {
      let percent = maxDiff === 0 ? 0 : (Math.abs(d) / maxDiff) * 100;
      return {
        val: d,
        h: percent,
        wave: this.data.wavelengths[index]
      }
    });

    this.setData({ diffData: diffs, chartBars: bars });
    setTimeout(() => { this.drawSpectralCurve(diffs); }, 300); // 延迟绘制，确保Canvas组件已渲染
  },
  // Nav to detail page
  
  // 绘制光谱曲线 (Canvas 2D)
  drawSpectralCurve(rValues) {
    const query = wx.createSelectorQuery().in(this);
    query.select('#spectralCanvas')
      .fields({ node: true, size: true })
      .exec((res) => {
        if (!res[0]) {
           console.log("Canvas not found");
           return;
        }
        const canvas = res[0].node;
        const ctx = canvas.getContext('2d');
        const width = res[0].width;
        const height = res[0].height;

        // 初始化高清屏渲染
        const dpr = wx.getSystemInfoSync().pixelRatio;
        canvas.width = width * dpr;
        canvas.height = height * dpr;
        ctx.scale(dpr, dpr);

        // 清空画布
        ctx.clearRect(0, 0, width, height);

        // 如果全为0则不画
        if (rValues.every(v => v === 0)) return;

        // 获取最大最小值用于计算Y坐标
        let maxR = Math.max(...rValues);
        let minR = Math.min(...rValues);
        if (maxR === minR) { maxR += 0.1; minR -= 0.1; }
        
        // 留出边距
        const padding = 20; 
        const chartW = width - padding * 2;
        const chartH = height - padding * 2;

        const xStep = chartW / (rValues.length - 1);

        // 画网格线和坐标系
        ctx.strokeStyle = '#eeeeee';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 0; i <= 4; i++) {
            let y = padding + i * (chartH / 4);
            ctx.moveTo(padding, y);
            ctx.lineTo(width - padding, y);
        }
        ctx.stroke();

        // 绘制平滑光谱曲线
        let points = [];
        for (let i = 0; i < rValues.length; i++) {
          let x = padding + i * xStep;
          let y = padding + chartH - ((rValues[i] - minR) / (maxR - minR) * chartH);
          points.push({x, y});
        }

        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        for (let i = 0; i < points.length - 1; i++) {
          let p0 = (i > 0) ? points[i - 1] : points[0];
          let p1 = points[i];
          let p2 = points[i + 1];
          let p3 = (i != points.length - 2) ? points[i + 2] : p2;
          
          let cp1x = p1.x + (p2.x - p0.x) / 6;
          let cp1y = p1.y + (p2.y - p0.y) / 6;
          
          let cp2x = p2.x - (p3.x - p1.x) / 6;
          let cp2y = p2.y - (p3.y - p1.y) / 6;
          
          ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
        }
        ctx.lineJoin = 'round';
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#4fc08d';
        ctx.stroke();

        // 绘制数据点与数值标注
        ctx.fillStyle = '#1989fa';
        ctx.font = '10px sans-serif';
        ctx.textAlign = 'center';
        
        for (let i = 0; i < rValues.length; i++) {
          let x = padding + i * xStep;
          let y = padding + chartH - ((rValues[i] - minR) / (maxR - minR) * chartH);
          
          ctx.beginPath();
          ctx.arc(x, y, 4, 0, 2 * Math.PI);
          ctx.fill();
          
          // 画文字(值和波长)
          ctx.fillStyle = '#333333';
          ctx.fillText(rValues[i].toFixed(4), x, y - 10);
          ctx.fillStyle = '#999999';
          ctx.fillText(this.data.wavelengths[i] + 'nm', x, height - 2);
          
          ctx.fillStyle = '#1989fa';
        }
      });
  },
  viewData() {
    if (!this.data.whiteboardData || this.data.whiteboardData[0] === 0) {
      wx.showToast({ title: '暂无数据，请先进行测试', icon: 'none' });
      return;
    }
    // Store current state in global app data to be read by detail page
    app.globalData.currentTestResult = {
      wavelengths: this.data.wavelengths,
      whiteboardData: this.data.whiteboardData,
      detectionData: this.data.detectionData,
      diffData: this.data.diffData
    };
    wx.navigateTo({ url: '/pages/detail/detail' });
  }
});

