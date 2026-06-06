# Codex Message Timestamps Script

Codex++ 用户脚本插件。它会在 Codex 对话页面为用户消息显示发送时间，并在 Codex 回复结束后显示完成时间。

GitHub 地址：

    https://github.com/epstomai/codex-message-timestamps-script

## 功能

- 用户发送消息后，在对应用户消息旁显示发送时间。
- Codex 输出结束后，在对应 assistant 回复旁显示完成时间。
- 将已观察到的时间记录保存到浏览器 `localStorage`，刷新或切换会话后可以恢复。
- 支持通过 DOM 完成态、`fetch`、XHR 和 WebSocket 响应判断 Codex 回复完成。
- 以 Codex++ 用户脚本形式运行，不需要修改 Codex App 文件。

## 安装方式

### 方式一：手动安装

1. 打开 Codex++ 管理工具。
2. 进入“用户脚本”页面，查看本地用户脚本目录。
3. 将 `scripts/codex-message-timestamps.js` 放入用户脚本目录。
4. 在 Codex++ 中重新加载用户脚本，或重启 Codex++。

Windows 默认目录通常是：

    %APPDATA%\Codex++\user_scripts

macOS 默认目录通常是：

    ~/.config/Codex++/user_scripts

### 方式二：脚本市场

如果你维护自己的 Codex++ 脚本市场，可以将本仓库的 `index.json` 合并到市场清单，或直接引用：

    https://raw.githubusercontent.com/epstomai/codex-message-timestamps-script/main/index.json

## 显示示例

    发送时间 06/07 01:48:30
    完成时间 06/07 01:49:12

## 开发验证

    npm test
    npm run check:index

## 注意

插件只会记录它实际观察到的发送时间和完成时间。对于安装前的历史消息，如果 Codex 页面本身没有暴露时间字段，插件不会猜测历史时间。

Codex 页面结构和 API 响应字段可能随版本变化。插件会尽量从常见的 DOM 完成态和网络响应中判断回复结束，如果上游页面或字段变化，可能需要更新选择器或解析逻辑。
