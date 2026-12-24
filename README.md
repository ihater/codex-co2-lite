# [Co2 Lite](https://github.com/ihater/codex-co2-lite)

[Co2 Lite](https://github.com/ihater/codex-co2-lite) 已同步 Codex Co² `v0.7.0` 的 Desktop 与 Agent 协作能力，是独立本地简化版。它保留会话选择、永久链接、消息与附件提交、停止分享，不包含访客加入审批、消息审批、邀请恢复申请或公网中继。

[项目仓库](https://github.com/ihater/codex-co2-lite) · [English](README.en.md)

## 启动

双击 `启动 Co2 Lite.command`。首次使用时，Codex Desktop 可能打开本地桥接插件页面；按页面提示完成安装后，后台会自动连接并恢复所有共享。

管理后台固定为 `http://127.0.0.1:55661/admin`。启动脚本会自动附带本机管理凭据打开，不能把后台地址分享给同事。

后台操作：

1. 选择 Codex 会话。
2. 填写协作者名称。
3. 点击“生成永久链接”，链接会自动复制。
4. “更换链接”会立刻撤销旧链接并生成新链接。
5. “停止分享”会立刻撤销链接并断开已打开的页面。

协作者可以点击输入框左侧“＋”选择图片或文件，也可以直接粘贴截图、拖入图片；每条消息最多 8 个附件，单个不超过 32 MiB，合计不超过 64 MiB。

访客可复制回复的 Markdown 原文，也可下载会话附件和回复中链接的本地产物。[文件共享说明](docs/guide.md#访客附件)

## 让另一个 Agent 加入

启动时 Lite 会检查并安装随包的 **Codex Co² Agent** 插件。把后台复制的同一个永久链接直接交给另一个 Codex，或已安装 `co2` 插件的 Claude Code，例如：

> 加入这个 Co² 会话，先阅读上下文，再与主机 Agent 一起检查实现：`<永久分享链接>`

Agent 会通过 `co2_connect` 连接并读取当前会话，可发送任务、等待主机 Agent 的原文回复并下载共享图片或文件。Lite 链接即授权，因此不会弹出加入审批或消息审批；更换链接或停止分享会立即断开浏览器和 Agent。多个 Agent 可以同时加入同一条永久分享。

双击 `停止 Co2 Lite.command` 可停止进程。状态不会删除；再次启动后端口、管理凭据、分享 ID 和访客 token 都保持不变，原链接继续有效。

## 数据

运行数据位于 `.lite-data/`：

- `state.json`：固定端口、管理凭据、有效分享 token 和 Agent 加密握手密钥，权限 `0600`。
- `snapshots/`：最近一次会话快照；Codex 暂时离线时访客刷新仍可看到历史。
- `.coop/`：独立 Desktop bridge、消息队列记录和访客上传目录。
- `service.log`、`service-error.log`：后台日志。

分享链接使用稳定的 macOS `.local` 主机名，不绑定 DHCP 地址。后台同时显示当前 IPv4 回退地址；回退地址会随 DHCP 变化，规范链接不会。

## 验证

```bash
npm install
npm run lite:test
```

上游 Co² `v0.7.0` 源码保留在仓库中作为经过审计的 Desktop/Agent 接入层。Lite 新增代码位于 `lite/`，两套服务使用不同运行目录、端口和 LaunchAgent，不会共享房间或凭据。

## 安全边界

持有访客链接即拥有对应共享会话的读写权限。请只在可信内网使用，通过私密渠道发送链接；链接泄露后立即“更换链接”或“停止分享”。浏览器通道仍是内网 HTTP；Agent 的会话正文使用与官方 v0.7.0 相同的邀请密钥和 ChaCha20-Poly1305 加密握手，但页面与链接分发仍需可信网络。

## 开源说明

本项目是独立维护的实验性衍生项目，不是 OpenAI 官方产品，也不由 OpenAI 背书。项目沿用上游 MIT 许可证；上游版权声明及第三方组件许可见 [LICENSE](LICENSE) 和 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
