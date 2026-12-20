# ScoreAlong（循谱） 工程约定

先读 README.md、docs/development.md 和 licenses/SOURCES.md。开发与测试仅使用本项目和隔离的模拟数据。

- 领域计算使用 MIDI 数值和原始 Hz，音名仅用于显示。使用单调时间戳，缺帧不能算作持续发声。口琴改动覆盖吹吸、推键、重复音和末孔两种配置。
- 麦克风由用户主动启用。处理取消、授权拒绝和页面退出，只有用户明确保存时才持久化录音。自动化使用模拟输入。
- 数据库和备份格式独立于应用版本。改动结构时保留旧记录，补充迁移测试。界面变化检查 1220×806 与 940×660。
- 提交前运行 npm run check 与 npm run check:public。涉及前端时另跑 npm run test:ui 和对应专项。桌面改动用 npm run mac:build 和 bash scripts/verify-mac.sh 验证。
- 保留锁文件及第三方声明。禁止提交个人曲谱和录音、凭证、模型权重、测试产物和构建目录。
