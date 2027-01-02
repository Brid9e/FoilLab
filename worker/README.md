# FoilLab 资源代理 Worker

GitHub Pages 只能托管 1 GB 以内的静态文件，而完整目录的资源约 12 GB。这个 Worker 把 `/extracted/*` 请求转发到 ChainSkins 的资源服务，并补上 CORS 响应头，页面因此可以按需加载任何枪械、涂装和贴纸。

## 部署

```sh
cd worker
npx wrangler deploy
```

首次使用会要求登录 Cloudflare。部署完成后会得到一个地址，例如 `https://foillab-assets.<你的子域>.workers.dev`。

然后在 GitHub 仓库 **Settings → Secrets and variables → Actions → Variables** 新建变量：

- `ASSET_PROXY_URL` = 上面的 Worker 地址（不要带结尾斜杠）

可选：在 `worker/wrangler.toml` 里设置 `ALLOWED_ORIGIN = "https://<用户名>.github.io"` 限制来源。

推送到 `main` 后工作流会自动用 `VITE_ASSET_PROXY=$ASSET_PROXY_URL` 构建。前端会先请求本地 `./assets/extracted/...`，404 或打包资源失败时再回退到 `$ASSET_PROXY_URL/extracted/...`；预览图加载失败时也会自动改写为代理地址。

## 限制

Worker 只允许 `GET`/`HEAD` 访问 `/extracted/` 下路径，不代理任意 URL。上游资源版权归各自权利人所有，公开分发前请确认授权（见项目根目录 README）。
