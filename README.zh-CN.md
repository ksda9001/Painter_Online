# Painter Online · 在线共享画板

[English](README.md)

无需登录的 Paint 风格多人画板。访客打开同一页面即可查看和继续编辑同一张画作。Canvas 保存在 Cloudflare Workers KV 并跨设备同步。页面没有账户、密码或私有画室；任何访客都能读写，请勿加入私密内容，重要画作及时保存 PNG。

## 功能与操作

- Windows 11 Paint 风格：File / Edit / View、选择、图像、画笔、工具、形状、配色功能区；移动端横向滚动，状态栏显示同步。
- 铅笔、油漆桶、文字、橡皮、取色、放大镜，各式画笔（标记、书法、喷笔、蜡笔等）与线、曲线、矩形、圆角矩形、椭圆、三角形、菱形、多边形和箭头。
- Color 1 为前景、Color 2 为背景，左键/右键分别使用两种颜色，橡皮擦使用 Color 2。可调整线宽、颜色和缩放。
- 矩形选区可拖移。Ctrl+C / Cmd+C 复制，Ctrl+V / Cmd+V 粘贴到画布指针（未在画布上时使用上一位置，初次默认左上角）；Delete 用背景色填充选区。可重复粘贴。
- 撤销、重做、水平/垂直翻转、左右旋转、缩小到 90%、另存 PNG。**New 清除整个共享画板**，所有访客受影响，请先备份。
- 初始 1600×1000 px；90° 旋转后共享尺寸转换为 1000×1600 px，所有设备重放相同尺寸。普通缩放和手柄只影响视图、不修改保存画布，保持比例；缩放超出窗口时通过工作区滚动查看。

## 多设备同步

画板保存操作序列和版本。检测冲突时以服务器画作为基准，只合并本机真正新增的操作；不会恢复其他设备已删除操作，也不会在更新的服务器画板上自动重复冲突的清屏或撤销。正在绘制或发送时完成的操作随后保存。离线首次读取失败不会写入空数据，保存失败采用退避重试，状态栏说明未保存/离线或画板过大。超限请先导出 PNG。

当前使用 Workers KV 的版本检查与轮询，不是原子 compare-and-set；同时写入和最终一致性仍可能产生竞态，**不能承诺绝对无冲突**。重要画作需另存本地。

## 首次绘画示例（独立本地画板）

适合公开可见的共享草图；机密稿件应使用私有画板。回归测试要求 Node.js 22+。

```bash
git clone https://github.com/ksda9001/Painter_Online.git
cd Painter_Online
# 当前 PR 尚未合并时切换到功能分支；合并后跳过此行
git switch dot/painter-reliability-seo-20261227
npx wrangler pages dev public --kv PAINTER
```

在两个独立浏览器窗口打开终端输出的本地地址。A 选择铅笔、Color 1 和较小笔尖，画一条线，等同步状态显示已保存；B 随后同步到这条线。尝试 Select 移动/复制线条，再撤销一次，并导出 PNG 保存。**清屏、旋转、并发撤销冲突只在本地模拟画板验证，不在公开画板或生产连接的部署预览操作。**

| 常见问题 | 排查 |
|---|---|
| 缩放不改变画布数据 | 缩放与手柄仅改变视图；需要时滚动工作区。 |
| B 不更新 | 查看 A 已保存状态，让 B 可见并等待轮询；核实相同 KV 绑定。 |
| 未保存、离线、超限或冲突 | 离开前导出当前可见画布 PNG，保留本地内容；不要点 New 解决故障。 |
| 触屏行为异常 | 核查当前工具、缩放和设备输入；移动端工具区横向滚动。 |

源码：[页面](public/index.html)、[绘画客户端](public/app.js)、[API](functions/api/board.js)、[测试](tests/)。

### KV 配置示例

```toml
[[kv_namespaces]]
binding = "PAINTER"
id = "<your-existing-kv-namespace-id>"

[[env.preview.kv_namespaces]]
binding = "PAINTER"
id = "<your-existing-kv-namespace-id>"

[[env.production.kv_namespaces]]
binding = "PAINTER"
id = "<your-existing-kv-namespace-id>"
```

已有部署保持原命名空间。若另做独立预览，应另设验证过的隔离 KV，而非把生产命名空间作为测试环境。

## 本地预览

需要 Node.js。仓库根目录执行：

```bash
npx wrangler pages dev public --kv PAINTER
```

打开终端输出的本地网址。普通静态服务器仅展示页面，跨设备功能需要 Functions 和 KV。本地模拟独立 KV，不使用线上预览或生产数据。

## Cloudflare 部署

使用自己的 [Cloudflare Dashboard](https://dash.cloudflare.com/) Pages Git 项目：

| 设置 | 值 |
| --- | --- |
| Framework | None |
| Production branch | main |
| Build command | exit 0，或控制台允许留空 |
| Output directory | public |
| Root directory | 仓库根目录 |

[wrangler.toml](wrangler.toml) 是 Pages 配置来源；[public/](public/) 为静态文件，[functions/](functions/) 为 Pages Functions。需设置 `PAINTER` KV 绑定，不能复用剪贴板的 namespace。现有预览配置与生产共用一个 KV，请不要在其上执行写测试。升级时保持已有 namespace、`board` 键、操作格式；不需要数据迁移。后续对 main 的推送会触发部署。

## 测试与索引

Node.js 22 以上执行：

```bash
node --test tests/board.test.mjs tests/client.test.mjs
```

依赖本地 fake KV、DOM/canvas 模拟，并检验 API 与客户端冲突处理。可选真实 Chromium 验证：

```bash
npm install --no-save playwright
npx playwright install chromium
node tests/browser-smoke.mjs
```

测试服务使用内存 fake KV，不访问生产或预览。当前功能分支的模拟/静态测试已通过，但此前 Chromium 环境受限，真实浏览器测试仍待执行。

公开首页和帮助页提供 SEO 标题、规范 URL、静态说明和 Sitemap，API 返回 noindex；搜索引擎控制指令不是访问控制。
