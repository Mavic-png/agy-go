# AGY Go · 反重力（Antigravity）电脑与安卓同步工作台

像 **DSH Go** 一样实现电脑与安卓手机实时双向同步对话，同时附带官方 **Antigravity 2.0 桌面端只读镜像与一键接力**。

## 核心能力

- **电脑 ↔ 安卓 100% 双向实时同步**：PC Web 工作台与安卓 APK 同连本机 `Antigravity Sync Hub`（驱动本机 `agy acp`），项目列表、历史对话、日常对话、流式思考/正文、工具卡、计划进度、模型与权限切换实时广播同步。
- **高密度遥测与精细控制**：上下文窗口占用条、实时 TPS 速率、运行中支持「排队续发 / 插队打断 / 停止」、审批卡片、原生多题问答（Elicitation）、Git Diff 审阅、电脑目录远程浏览。
- **官方 Antigravity 2.0 伴生镜像**：自动只读同步 `~/.gemini/antigravity/brain` 与 `~/.gemini/antigravity-cli/brain` 中的历史和运行中对话，支持「一键带上下文转入同步工作台」继续双向交互。
- **国内安卓免 GMS 后台通知值守**：原生 Kotlin `ForegroundService` 常驻「AGY Go 正在值守」+ 25 秒 HTTP 长轮询，不依赖 Google 服务，锁屏也能收到审批与完成提醒。
- **灵活连接与安全模型**：同一 Wi-Fi 扫码直连、Tailscale 自定义地址、或一键开启 Cloudflare Tunnel 外网穿透；采用 **15 秒一次性 WebSocket 票据**（长期令牌永不进 URL）、电脑端手动批准新设备、白名单 CORS、默认禁止远程 `bypassPermissions`（`AGY_GO_ALLOW_BYPASS=1` 可显式放行）、屏蔽 `.ssh`/`.gemini` 凭据目录，以及安卓 **AndroidKeyStore AES-256-GCM** 密文存储。
- **技术栈说明**：本项目名称 `AGY Go` 取意「像 DSH Go 一样随身同步」，实际技术栈为 **TypeScript (Node.js) + React/Vite + Capacitor + 原生 Kotlin Android**（非 Go 语言）。

## 快速使用

> 完整图文步骤（含首次登录、Windows 防火墙放行、国产安卓保活、Cloudflare/Tailscale 外网穿透与 FAQ）请查看 **[安装与使用教程 (docs/INSTALL.md)](docs/INSTALL.md)**。

1. **登录与启动电脑端 Sync Hub**：首次先执行 `agy acp --login`，随后 Windows 双击 `start-hub.bat`（macOS/Linux 运行 `./start-hub.sh`），或在终端运行：
   ```powershell
   npm run start:hub
   ```
   终端会直接打印配对二维码，电脑浏览器打开 `http://127.0.0.1:17480` 即可使用电脑端同步工作台。
2. **安装安卓 APK**：将 `dist/agy-go-android.apk` 发送到安卓手机安装。
3. **扫码同步**：打开手机 App → 点「连接」→ 扫描电脑终端或网页端二维码 → 开启「免 GMS 后台通知值守」并允许电池优化豁免。
4. **重新编译 APK**：修改代码后运行 `.\build-apk.ps1` 即可更新 `dist/agy-go-android.apk`。

## 可选：注册为 Antigravity Sidecar 自启

将 `bridge/sidecar.json` 复制到 `~/.gemini/config/sidecars/agy-go/sidecar.json` 并将 `args` 改为绝对路径 `["f:/geminiapp/bridge/dist/index.js"]`，即可随反重力自动拉起。
