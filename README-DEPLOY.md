# 部署到 Cloudflare Pages（Git 集成版）

本仓库是「极简导航页」的网页版，入口 `index.html`，云同步接口在 `functions/api/sync.js`。

## 一、Cloudflare Pages 连接本仓库（推荐）
1. Cloudflare 控制台 → Workers & Pages → Create → Pages → **Connect to Git**。
2. 授权 GitHub，选择仓库 `daohangye`，分支 `main`。
3. 构建配置：Framework 选 **None**，Build command 留空，**Build output directory 填 `.`**。
4. Save and Deploy。首次会构建并发布，得到 `https://daohangye.pages.dev`。
5. 之后每次 `git push` 到 `main` 会自动重新部署。

## 二、开启云同步（KV 绑定）
1. Cloudflare 控制台 → Workers & Pages → **KV** → Create namespace（例如 `NAV_SYNC`），记下命名空间 ID。
2. 进入 Pages 项目 `daohangye` → Settings → **Functions → KV namespace bindings** → Add binding：
   - Variable name：`SYNC_KV`（必须一致）
   - KV namespace：选择刚创建的命名空间
3. 保存后重新部署一次（或再 push 一次），`/api/sync` 即可用。

> 仓库中的 `wrangler.toml` **不写死任何 KV ID**，绑定统一在控制台配置，方便任何人用自己的账号部署。

## 三、或者用命令行部署（可选）
```bash
npx wrangler@latest login
npx wrangler@latest kv namespace create NAV_SYNC
# 把输出的 id 填入本地 wrangler.toml 的 [[kv_namespaces]]，或改用控制台绑定
npx wrangler@latest pages project create daohangye --production-branch=main
npx wrangler@latest pages deploy . --project-name=daohangye --branch=main
```

## 四、绑定自定义域名（可选）
- Pages 项目 → Custom domains → Set up a custom domain → 输入 `dh.example.com`（同账号域名会自动建 CNAME）。
- 或手动在域名 DNS 添加：CNAME `dh` → `daohangye.pages.dev`，代理开启（橙云），再回到 Pages 添加该域名。
- 等待证书签发后用 `https://dh.example.com` 访问。

## 五、云同步用法
- 设置 → 数据 → 云同步码：输入 6 位以上同步码 → 「上传到云端」。
- 换设备或清缓存后：打开同一站点 → 输入同一同步码 → 「从云端恢复」。
- 同步码即凭据，知道的人都能读写；配置存于你自己的 Cloudflare KV，单条上限 25MiB。

## 六、说明 / 限制
- 纯静态站点，无构建命令；Build output directory 为 `.`。
- 收藏、背景、搜索引擎默认存浏览器 `localStorage`；云同步后跨设备可用。
- 网页版无法像扩展那样抓取页面真实图标（跨域限制），图标回退为站点 favicon 或首字母头像。

## 目录
```
index.html              页面入口
css/newtab.css          样式
js/newtab.js            交互逻辑
icons/*.png             图标
functions/api/sync.js   云同步接口（Pages Function）
_headers                响应头（缓存与安全）
wrangler.toml           部署配置（不含密钥/ID）
```
