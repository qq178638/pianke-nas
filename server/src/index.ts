import { createApplication } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const services = createApplication(config);
const server = services.app.listen(config.port, config.host, () => {
  console.log(`[片刻] 已启动：http://${config.host}:${config.port}`);
  console.log(`[片刻] 媒体目录：${config.mediaDirs.join('  |  ')}`);
  void services.scanner.scan().catch((error) => console.error('[片刻] 初次扫描失败：', error));
});

if (config.scanIntervalMinutes > 0) {
  const interval = setInterval(() => {
    if (services.scanner.getState().running) return;
    void services.scanner.scan().catch((error) => console.error('[片刻] 定时扫描失败：', error));
  }, config.scanIntervalMinutes * 60 * 1000);
  interval.unref();
}

function shutdown(signal: string): void {
  console.log(`[片刻] 收到 ${signal}，正在安全退出…`);
  services.hls.shutdown();
  server.close(() => {
    services.db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 4000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
