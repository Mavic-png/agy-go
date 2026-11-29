# AGY Go 安装与使用教程（Windows / macOS / Linux + Android）

本教程带你从零完成 **AGY Go** 电脑端 Sync Hub 与安卓手机端 APK 的安装、扫码配对、免 GMS 后台通知值守以及外网远程访问配置。

---

## 目录

1. [环境准备](#1-环境准备)
2. [电脑端安装与启动](#2-电脑端安装与启动)
3. [安卓手机安装 APK](#3-安卓手机安装-apk)
4. [局域网扫码配对与审批](#4-局域网扫码配对与审批)
5. [开启免 GMS 后台通知值守（锁屏提醒）](#5-开启免-gms-后台通知值守锁屏提醒)
6. [出门远程连接（Cloudflare Tunnel / Tailscale）](#6-出门远程连接cloudflare-tunnel--tailscale)
7. [日常使用与官方 2.0 一键接力](#7-日常使用与官方-20-一键接力)
8. [可选：环境变量与 Sidecar 自启](#8-可选环境变量与-sidecar-自启)
9. [常见问题排查（FAQ）](#9-常见问题排查faq)

---

## 1. 环境准备

### 电脑端（必需）
- **Node.js ≥ 22**（推荐最新 LTS，验证命令：`node -v`）
- **Antigravity CLI (`agy`)**（验证命令：`agy --version`）
- **首次登录 Google 账号**：在电脑终端运行一次：
  ```bash
  agy acp --login
  ```
  按终端输出链接在浏览器完成登录即可。

### 手机端
- **Android 6.0+（API 23+）**，不依赖 Google 移动服务（GMS），支持小米、华为、OPPO、vivo 等国产系统。
- **iOS / iPad / 另一台电脑**：无需安装 App，直接用浏览器访问电脑端局域网或隧道网址即可配对使用。

> **提示**：仅使用现成的 `agy-go-android.apk` 不需要安装 JDK 或 Android SDK；仅在需要自己修改代码并重新打包 APK 时才需要 JDK 21 + Android SDK（API 35）。

---

## 2. 电脑端安装与启动

### 2.1 从 GitHub 克隆并构建（首次安装）

```bash
git clone https://github.com/Mavic-png/agy-go.git
cd agy-go
npm install
npm run build
```

### 2.2 启动 PC Sync Hub

- **Windows**：直接双击项目根目录的 `start-hub.bat`，或在终端运行：
  ```powershell
  npm run start:hub
  ```
- **macOS / Linux**：
  ```bash
  ./start-hub.sh
  # 或 npm run start:hub
  ```

启动后终端会打印本机局域网地址与配对二维码，电脑浏览器打开 `http://127.0.0.1:17480` 即可进入工作台。

- 看到页面显示 `已连接 agy CLI x.y.z · N 个可用模型` 即表示电脑端就绪。
- 如果提示 `login_required`，请先在终端完成 `agy acp --login`，然后点击网页上的 **「🔄 刷新状态」**。

---

## 3. 安卓手机安装 APK

### 方式 A：直接安装已打包好的 APK（推荐）
1. 获取 `dist/agy-go-android.apk`（本地构建产物，或到 GitHub 仓库的 **Actions → CI → Artifacts → `agy-go-android-debug`** 下载最新构建包）。
2. 通过微信、QQ、数据线或局域网传输工具把 APK 发到手机。
3. 在手机上点击安装；首次安装非商店应用时，按系统提示打开 **「允许安装未知来源应用」**。

### 方式 B：自行修改源码后重新编译 APK
需本机配置 **JDK 21** 与 **Android SDK（API 35）**，并在 `app/android/local.properties` 指定 `sdk.dir`，然后运行：
- Windows PowerShell：
  ```powershell
  .\build-apk.ps1
  ```
- macOS / Linux：
  ```bash
  npm run build
  npm --workspace=@agy-go/app run cap:sync
  cd app/android && ./gradlew :app:assembleDebug
  ```
编译完成后安装包位于 `dist/agy-go-android.apk`（或 `app/android/app/build/outputs/apk/debug/app-debug.apk`）。

---

## 4. 局域网扫码配对与审批

1. 确认**手机和电脑连接在同一个 Wi-Fi**。
2. 电脑浏览器打开 `http://127.0.0.1:17480` → 点击左侧顶栏 **「连接」**，页面会展示配对二维码。
3. 手机打开 **AGY Go** → 点击 **「📷 扫描电脑端 AGY Go 二维码」**，对准电脑屏幕扫码。
4. **电脑端手动批准（防陌生设备接入）**：
   - 扫码后手机会显示「请求已发送！请在电脑端点击批准…」。
   - 回到电脑端「连接」弹窗 → 在 **「设备配对审核与管理」** 列表中找到刚连入的设备 → 点击 **「批准」**。
   - 约 1~2 秒后手机自动进入同步工作台，后续长期免重复扫码；如需撤销某台设备，在电脑端点击 **「吊销」** 即可立刻强制踢下线。

> **iPhone / iPad / 另一台电脑浏览器**：直接在浏览器打开电脑的局域网地址（如 `http://192.168.1.10:17480`）或外网隧道地址，在自动弹出的连接窗中粘贴电脑端「连接」面板里显示的**令牌**（或二维码 JSON）即可同步使用。

---

## 5. 开启免 GMS 后台通知值守（锁屏提醒）

国产安卓手机默认无 Google 推送服务（GMS），AGY Go 内置原生前台长轮询服务，锁屏也能实时弹出「等你审批 / 任务完成 / 异常提醒」通知，点击通知直接跳转到对应会话：

1. 在手机 App 点击左上角 **「连接」** → 找到 **「免 GMS 后台通知值守」** 卡片。
2. 点击 **「开启值守」**，在系统权限弹窗中务必选择 **「允许通知」**（Android 13+ 拒绝后无法弹出提醒）。
3. 点击 **「允许后台运行」**，在系统弹窗中允许电池优化豁免。
4. 点击 **「发测试通知」**，确认通知栏立刻弹出 `AGY Go 测试通知`。
5. **国产 ROM 保活建议**（小米 / 华为 / OPPO / vivo / 荣耀）：
   - 在系统「应用信息 → 耗电管理」中设为 **无限制**，打开 **允许自启动**；
   - 在多任务后台界面下拉锁定 AGY Go 卡片，防止系统锁屏后清理前台服务。
6. 若出现连接异常或授权失效，值守卡片会直接以红字展示详细报错与最近心跳时间。

---

## 6. 出门远程连接（Cloudflare Tunnel / Tailscale）

### 方式 A：Cloudflare Quick Tunnel（免账号，一键启用）
1. 电脑安装 `cloudflared`：
   - Windows：`winget install Cloudflare.cloudflared`
   - macOS：`brew install cloudflared`
   - Linux：参考 [Cloudflare 官方下载页](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)
2. 电脑端 `http://127.0.0.1:17480` → **「连接」** → 找到「Cloudflare Tunnel 外出穿透」→ Token 留空 → 点击 **「开启外网穿透」**。
3. 等待生成 `https://xxxx.trycloudflare.com` 公网地址后，手机重新扫码配对。
4. 配对时 AGY Go 会同时保存 **外网隧道（主）+ 局域网（备）** 双地址：出门自动走隧道，回家连 Wi-Fi 且隧道离线（502–530）时自动无感降级回局域网。

### 方式 B：Cloudflare Named Tunnel（固定自定义域名）
在 Cloudflare Zero Trust 控制台创建 Tunnel 并将公网域名指向 `http://127.0.0.1:17480` 后，在电脑端「连接」面板填入 **Named Tunnel Token** 与**绑定的公网域名**（如 `https://agy.example.com`），再点「开启外网穿透」。

### 方式 C：Tailscale 异地组网（无需公网暴露，强烈推荐）
电脑和手机都安装并登录同一个 Tailscale 账号，手机打开 AGY Go → **「连接」** → 手动输入电脑的 Tailscale IP 地址（如 `http://100.88.x.x:17480`）与电脑端令牌即可直连。

---

## 7. 日常使用与官方 2.0 一键接力

- **同步工作台**：电脑或手机任意一端点击 **「+ 新建」**，选择项目目录（或点「日常」直接闲聊），即可开始双端实时同步。支持切换模型、思考强度（`effort`）、权限模式、运行中「排队 / 插队 / 停止」、远程审批、Git Diff 着色审阅、点击标题行内重命名、粘贴/压缩图片及代码块一键复制。
- **官方 2.0 镜像与接力**：切到左侧 **「官方 2.0」** 标签，可只读同步查看电脑上官方 Antigravity 2.0 桌面端与独立 `agy CLI` 的历史/进行中对话；点击 **「一键转入同步工作台」** 会自动推断原项目目录（也可手动修改）并带摘要上下文继续双向对话。
- **多台电脑管理**：手机支持保存多台电脑主机，在侧边栏顶部下拉框或「连接」面板中可一键切换并自动热更新后台值守目标。

---

## 8. 可选：环境变量与 Sidecar 自启

### 环境变量
参考根目录 [.env.example](../.env.example)，常用变量：
- `AGY_GO_PORT`：监听端口，默认 `17480`
- `AGY_GO_BIND`：监听网卡，默认 `0.0.0.0`（仅本机可用时可改为 `127.0.0.1`）
- `AGY_GO_HOST_NAME`：自定义电脑显示名称
- `AGY_GO_ALLOW_BYPASS`：默认 `0`（安全起见禁止远程跳过审批）；仅在确需开启 `bypassPermissions` 时设为 `1`

### 注册为 Antigravity Sidecar 随主程序自启
将 `bridge/sidecar.json` 复制到 `~/.gemini/config/sidecars/agy-go/sidecar.json`，并将里面的 `args` 改为你的实际绝对路径（例如 `["F:/geminiapp/bridge/dist/index.js"]`），重启 Antigravity 即可自动拉起 Hub。

---

## 9. 常见问题排查（FAQ）

1. **手机和电脑在同一 Wi-Fi，扫码后一直转圈 / 连不上？**
   - **最常见原因**：Windows 防火墙拦截了 `17480` 入站端口（尤其 Wi-Fi 网络类型是「公用网络」时）。
   - **解决**：以**管理员身份**打开 PowerShell 执行以下放行规则：
     ```powershell
     New-NetFirewallRule -DisplayName "AGY Go Sync Hub (TCP 17480)" -Direction Inbound -Protocol TCP -LocalPort 17480 -Action Allow
     ```
   - 另请确认路由器未开启「AP 隔离 / 访客 Wi-Fi 隔离」；如果手机开启了 VPN / 代理软件，请确认已开启「绕过局域网（Bypass LAN）」或临时关闭手机 VPN 测试。

2. **页面提示 `login_required`？**
   - 在电脑终端执行 `agy acp --login` 完成 Google 登录，再点网页端「🔄 刷新状态」。

3. **开启「跳过审批（bypassPermissions）」选项看不到或提示禁止？**
   - 出于安全默认关闭；若需要，请在启动前设置环境变量 `AGY_GO_ALLOW_BYPASS=1`（PowerShell：`$env:AGY_GO_ALLOW_BYPASS="1"; npm run start:hub`）。

4. **会触发自定义 Agent 4x 额度消耗吗？**
   - 不会。AGY Go 严格以默认 Agent 启动 `agy acp --process-per-session`，不传 `--agent` 参数，按官方默认 1x 计费。

5. **电脑端有多个虚拟网卡（WSL / Hyper-V / Docker），二维码里的局域网 IP 不对？**
   - `AGY Go` 已优先过滤虚拟网卡；如仍未选到物理 Wi-Fi IP，可在手机端手动输入 `ipconfig`（Windows）或 `ifconfig`（macOS/Linux）查到的真实局域网 IP（如 `http://192.168.x.x:17480`）加令牌连接。
