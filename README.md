# 🍅 范茄茄娱乐

一个像微博一样的轻量图文社交小站：所有人都能注册登录，发布图文动态、分享日常，支持点赞、评论、话题、搜索、个人主页。

- **前端**：原生 HTML / CSS / JavaScript（无构建步骤），响应式适配手机与电脑
- **后端**：[Supabase](https://supabase.com)（账号认证 + PostgreSQL 数据库 + 图片存储，免费额度足够小站使用）
- **托管**：[GitHub Pages](https://pages.github.com)（全球可访问的免费静态托管）

## ✨ 功能

- 邮箱注册 / 登录 / 退出（注册即登录，无需邮箱验证）
- 发布文字 + 最多 9 张图片的动态，图片直传对象存储
- 首页信息流（按时间倒序、分页加载）
- 点赞 / 取消点赞（计数自动维护）
- 评论 / 删除自己的评论
- 个人主页：头像、昵称、用户名、简介、动态数、获赞数、动态 / 赞过两个 Tab
- 编辑资料（昵称、用户名、简介、头像）
- `#话题#` 自动高亮、话题聚合、关键词搜索
- 图片九宫格 + 点击灯箱大图（左右切换、键盘方向键 / Esc）
- 帖子 / 主页链接一键复制分享
- 手机端底部导航，完整移动端适配

## 📁 目录结构

```
fanqiejie-entertainment/
├── index.html          # 页面结构（所有弹窗、三栏布局）
├── style.css           # 全站样式（番茄橙主题 + 响应式）
├── app.js              # 全部业务逻辑（路由 / 认证 / 发帖 / 互动）
├── config.js           # 站点配置：Supabase URL 与 anon key（部署时填写）
├── vendor/
│   └── supabase.js     # Supabase JS SDK（本地托管，不依赖 CDN）
└── sql/
    └── schema.sql      # 数据库表、触发器、RLS 策略、存储桶初始化脚本
```

## 🚀 部署架构

```
访客浏览器 ──► GitHub Pages（静态页面，全球 CDN）
                    │  调用
                    ▼
              Supabase（Auth 认证 / Postgres 数据 / Storage 图片）
```

### 首次部署步骤

1. **创建 Supabase 项目**
   - 用 GitHub 账号登录 <https://supabase.com>，新建项目（区域建议 `Southeast Asia (Singapore)`，离国内最近）。
   - 等待项目初始化完成。
2. **初始化数据库**
   - 进入 `SQL Editor` → `New query`，把 `sql/schema.sql` 整段粘贴执行。
3. **关闭邮箱确认（可选但推荐）**
   - `Authentication` → `Sign In / Providers` → `Email` → 关闭 `Confirm email` → 保存。
   - 这样新用户注册后直接登录，不依赖邮件。
4. **填写前端配置**
   - `Project Settings` → `API`，复制 `Project URL` 和 `anon public` key，填入 `config.js`。
5. **部署到 GitHub Pages**
   - 在 GitHub 新建**公开**仓库，把本目录全部文件上传（网页端 `Add file → Upload files` 拖拽即可）。
   - 仓库 `Settings` → `Pages` → `Source` 选 `Deploy from a branch`，Branch 选 `main` / `(root)`，保存。
   - 等待 1–2 分钟，访问 `https://<你的用户名>.github.io/<仓库名>/`。

## 🧪 本地运行

需要先在 `config.js` 填好 Supabase 配置，然后在本目录启动任意静态服务器：

```bash
# 方式一：Python
python -m http.server 8000

# 方式二：Node
npx serve .
```

浏览器打开 <http://localhost:8000>。

> 注意：直接双击 `index.html`（`file://` 协议）部分浏览器会限制模块/网络请求，建议用本地服务器。

## 🔄 以后更新网站

修改本地文件后，在 GitHub 仓库网页端 `Add file → Upload files` 重新上传同名文件覆盖即可，Pages 会在约 1 分钟内自动更新。

## 🔒 安全说明

- `config.js` 里的 **anon key 是公开密钥**，设计上就会出现在前端，安全由数据库的 **RLS（行级安全）策略**保证：任何人只能读公开数据，只能以自己的身份发帖 / 点赞 / 评论 / 上传图片，不能冒充他人或篡改数据。
- 数据库密码（service_role / database password）**绝不能**放进前端代码。
- 本站为免费方案，Supabase 免费项目长期无访问可能被暂停，访问时会自动唤醒；GitHub Pages 与 Supabase 在中国大陆的访问速度可能不稳定，如需更快可后续绑定自定义域名或迁移到 Vercel / Cloudflare Pages。
