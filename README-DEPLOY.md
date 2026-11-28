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

> 本仓库**不包含 `wrangler.toml`**，所有 KV 绑定统一在 Cloudflare 控制台配置，方便任何人用自己的账号部署。

## 三、或者用命令行部署（可选）
```bash
npx wrangler@latest login
npx wrangler@latest kv namespace create NAV_SYNC
# 然后在控制台把 KV 绑定到 Pages 项目（Variable name: SYNC_KV）
npx wrangler@latest pages project create daohangye --production-branch=main
npx wrangler@latest pages deploy . --project-name=daohangye --branch=main
```

## 四、绑定自定义域名（可选）
- Pages 项目 → Custom domains → Set up a custom domain → 输入 `dh.example.com`（同账号域名会自动建 CNAME）。
- 或手动在域名 DNS 添加：CNAME `dh` → `daohangye.pages.dev`，代理开启（橙云），再回到 Pages 添加该域名。
- 等待证书签发后用 `https://dh.example.com` 访问。

## 五、云同步用法（账号 + 密码）
- 设置 → 数据 → 云同步：输入**账号 + 密码** → 「上传到云端」（首次上传会自动创建账号）。
- 换设备或清缓存后：打开同一站点 → 输入同一账号 + 密码 → 「从云端恢复」。
- 账号即身份、密码即凭据：密码用随机盐 + PBKDF2-SHA256（10 万次迭代）哈希后存 KV，不明文保存；账号做小写归一 + SHA-256 作为 KV 键。
- 配置存于你自己的 Cloudflare KV，单条上限 25MiB；请牢记账号密码，忘记密码无法找回。
- 注意：旧版「同步码」数据与新账号体系不通用，升级后需用新账号重新上传一次。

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
```
