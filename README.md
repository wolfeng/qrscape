# QRscape · 码上社区

Turn any QR code into an interactive 3D city.

将二维码转化为可旋转、缩放的三维建筑社区。支持随时间变化的灯光、可拨动的灯牌，以及俯视二维码视图。

## 在线演示

[体验在线演示](https://shoremagic.design)

## 环境与启动

需要 Node.js 22.13 或更新版本，以及 pnpm。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开终端输出的本地地址。首页显示配置中的二维码，`/create` 或 `/create.html` 打开交互式生成器。

## 配置二维码和灯牌

修改 `config/site.json`。

```json
{
  "qrContent": "https://example.com",
  "sign": {
    "chinese": "码上社区",
    "english": "QRSCAPE"
  }
}
```

- `qrContent` 是首页和生成器共用的默认二维码内容，可以填写网址或普通文本。
- `sign.chinese` 和 `sign.english` 控制灯牌的中英文文字，同时用于载入画面和页面标题。
- 三个字段均需填写非空字符串。开发启动和构建前会检查配置，内容超出二维码容量时会报错。
- 配置在构建时写入静态文件，修改后需要重新运行 `pnpm build` 并部署新的 `dist`。
- 首页支持 `?content=...` 或 `?url=...` 临时覆盖二维码内容，参数值需要 URL 编码。未传参数或参数为空时使用配置。

## 构建与部署

```sh
pnpm typecheck
pnpm build
pnpm preview
```

构建结果位于 `dist/`，可将其中所有内容部署到静态站点根目录。预览地址由终端输出。`dist` 已加入 Git 忽略规则。

本版本使用根路径资源地址。如果使用 GitHub Pages，需要部署在站点根路径，例如用户站点或绑定自定义域名。仓库子路径部署需要另外适配资源路径。

## 显示与诊断

默认开启抗锯齿和实时阴影，渲染像素比上限为 2，Apple 移动设备限制为约 30 帧。静态模型按材质合并以降低绘制开销。

- `/?scene=off` 关闭三维场景，供排查浏览器问题。
- `/?scene=unbatched` 关闭几何体合并，保留共享材质，供对照性能。

项目使用 React、Three.js、QRCode 和 Vinext。本 GitHub 版本不展示备案号，默认二维码采用示例地址。
