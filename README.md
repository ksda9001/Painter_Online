# Painter_Online

一个在线画图板，打开后即可直接画画。没有账号和密码，任何人打开同一页面都能看到并继续编辑同一幅画。画面保存在 Cloudflare 上，其他设备打开后会同步看到。

工具接近 Windows 画图：铅笔、刷子、马克笔、书法笔、喷枪、蜡笔、橡皮、填充、取色、文字，以及直线、曲线、矩形、圆角矩形、椭圆、三角形、直角三角形、菱形、五边形、六边形和箭头。可以选调色板颜色或自定义颜色，也可以改粗细、撤销、重做和新建。

颜色 1 是前景色，颜色 2 是背景色。左键使用颜色 1，右键使用颜色 2。橡皮使用颜色 2。

同时在两台设备上画画时，后保存的一方如果发现版本冲突，会把双方的新笔画合并，避免直接覆盖掉另一台设备刚画的内容。

## 本地预览

共享保存依赖 Cloudflare Pages Functions 和 KV。只开普通静态服务器时，页面可以打开并画画，但无法同步到其他设备。

本地完整预览需要 Node.js，并在仓库根目录执行：

```bash
npx wrangler pages dev public --kv PAINTER
```

然后打开命令输出里的本地地址。`--kv PAINTER` 会在本地模拟名为 `PAINTER` 的 KV 绑定。

## 部署到 Cloudflare Pages

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/)，打开 **Workers & Pages**。
2. 选择 **Create application**，再进入 **Pages**，选择 **Import an existing Git repository**（导入现有 Git 仓库）。
3. 授权并选中本仓库 `Painter_Online`，然后开始设置。
4. 在构建与部署设置中填写：

| 配置项 | 值 |
| --- | --- |
| Framework preset（框架预设） | None（无） |
| Production branch（生产分支） | `main` |
| Build command（构建命令） | `exit 0` |
| Build output directory（构建输出目录） | `public` |
| Root directory（根目录） | 留空（仓库根目录） |

说明：

- 本站没有编译步骤。构建命令留空也可以；如果控制台要求必须填写，使用 `exit 0`。
- 网站文件位于 `public/`，因此输出目录必须设为 `public`，不要设为仓库根目录。
- `functions/` 目录中的 Pages Functions 会随项目一起部署，不需要另写构建命令。

### 必须绑定 KV

共享画面存放在 Workers KV 中。绑定名必须是 `PAINTER`。不要使用剪贴簿站点的 KV namespace，否则会覆盖那边的文字。

本仓库的 `wrangler.toml` 含有 `pages_build_output_dir`，因此 Pages 以该文件为配置来源。生产环境和预览环境的 KV 绑定都写在这个文件里：

```toml
[[kv_namespaces]]
binding = "PAINTER"
id = "a4132dbf430a47f1b790d6ecff91509e"

[[env.preview.kv_namespaces]]
binding = "PAINTER"
id = "a4132dbf430a47f1b790d6ecff91509e"

[[env.production.kv_namespaces]]
binding = "PAINTER"
id = "a4132dbf430a47f1b790d6ecff91509e"
```

只在控制台或 API 里给项目加绑定不够：生产部署会按 `wrangler.toml` 覆盖这些设置。如果以后更换 KV namespace，需要改上述 `id`，再重新部署。

部署成功后，Cloudflare 会提供 `*.pages.dev` 地址。之后每次推送到 `main` 都会自动重新部署。

## 使用说明

- 打开页面后即可用鼠标、触控板、手指或触控笔画画。
- 画画时页面不会跟着滚动或缩放。
- 在工具栏选择颜色、笔刷、橡皮、填充、文字或形状。
- 新建会清空所有设备上的共享画面。
