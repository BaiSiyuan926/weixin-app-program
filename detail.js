const app = getApp()
Page({
  data: {
    wavelengths: [1000, 1100, 1200, 1300, 1400, 1500],
    whiteboardData: [0,0,0,0,0,0],
    detectionData: [0,0,0,0,0,0],
    diffData: [0,0,0,0,0,0]
  },
  onLoad(options) {
    if (app.globalData.currentTestResult) {
      const data = app.globalData.currentTestResult;
      this.setData({
        wavelengths: data.wavelengths,
        whiteboardData: data.whiteboardData,
        detectionData: data.detectionData,
        diffData: data.diffData
      });
    }
  },
  exportData() {
    if (!this.data.whiteboardData || this.data.whiteboardData[0] === 0) return;

    let csvStr = "波长(nm),白板基准ADC,物质检测ADC,R\n";
    for(let i=0; i<6; i++){
      let wdStr = this.data.whiteboardData[i] !== undefined ? this.data.whiteboardData[i] : "";
      let ddStr = this.data.detectionData[i] !== undefined ? this.data.detectionData[i] : "";
      let diffStr = this.data.diffData[i] !== undefined ? this.data.diffData[i] : "";
      csvStr += `${this.data.wavelengths[i]},${wdStr},${ddStr},${diffStr}\n`;
    }

    wx.setClipboardData({
      data: csvStr,
      success: () => {
        wx.showToast({ title: '数据已复制，可去微信粘贴为表格格式', icon: 'none', duration: 3000 });
      }
    });
  }
})