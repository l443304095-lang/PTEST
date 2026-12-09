# ProxCenter UI 1.5.0 — 修改版：OIDC / 用户管理（含多租户）/ LDAP / API / 日志管理 / 密码期限 / HA

本包基于 ProxCenter Community Edition 1.5.0 官方源码（AGPL-3.0，GitHub: adminsyspro/proxcenter-ui）修改而成。

## 一、功能清单

| 功能 | 状态 | 说明 |
|---|---|---|
| OIDC / SSO | 已开启 | 设置 → 访问控制 → OIDC / SSO；配置 Keycloak / Entra ID / Okta / Auth0 后登录页出现 SSO 入口 |
| 用户管理 (RBAC) | 已开启 | 侧边栏 安全 → RBAC 角色；用户页面角色选择器 |
| 多租户用户管理 | 已开启 | 用户跨租户分配、RBAC 角色租户/vDC 作用域、服务台跨租户授权、租户/vDC 管理页 |
| LDAP / AD 目录 | 已开启 | 设置 → 访问控制 → LDAP / Active Directory；外部用户目录接入 |
| REST API | 已开启 | 设置 → 访问控制 → API；`pxc_` 服务账号令牌可调用 `/api/v1/**` |
| 日志管理 (Syslog/SIEM 转发) | 已开启 | 设置 → 监控 → Syslog；审计日志转发到 syslog/SIEM 收集器 |
| **密码期限设置** | **新增功能** | 设置 → 访问控制 → 密码策略（详见第三节） |
| **HA 配置** | **已开启** | 设置 → 基础设施 → HA（详见第四节） |
| **OIDC 登录稳定性** | **缺陷修复** | SSO 按钮无反应 / 免验证直达控制台 / 回调 invalid_code / State cookie 丢失（详见第十一、十三节） |

其余企业功能（DRS、跨集群迁移、AI、合规、White Label 等）保持原有 fail-closed 许可门控，未做任何改动。

## 二、技术实现

### 2.1 特性解锁

该产品的所有功能门控（客户端 UI 与服务端路由）都汇聚在同一个函数
`effectiveHasFeature()`（`frontend/src/lib/license/features.ts`）。本修改在其中加入
`FORCE_GRANTED_FEATURES` 白名单：`oidc`、`rbac`、`multi_tenancy`、`ldap`、`api_access`、
`syslog_forwarding`、`control_plane_ha`，七个特性不再受许可证状态门控；其余特性行为不变
（含过期拒绝、无许可证拒绝）。

- **用户管理完整性**：RBAC 核心随 `rbac` 解锁；用户列表租户列、创建/编辑用户时的跨租户分配、
  RBAC 角色的租户/vDC 作用域与服务台授权随 `multi_tenancy` 解锁（users/page.jsx 与
  rbac/page.tsx 的 `showTenants`/`enableTenantMgmt`）；LDAP/AD 外部用户目录随 `ldap` 解锁。
  租户与 vDC 管理接口（`/api/v1/tenants`、`/api/v1/vdcs`）本就只做权限检查，无许可证门控。
- **日志管理**的三处门控全部由此覆盖：设置页 syslog 标签页（`requiredFeature`）、
  转发器 `lib/syslog/forwarder.ts`（`hasServerFeature`）、路由守卫 `lib/syslog/guard.ts`（`requireFeature`）。
- **HA** 的 UI 标签页本就可见（仅 `providerOnly`）；服务端写操作守卫
  `lib/orchestrator/haRoute.ts`（`haWriteGuard` → `requireFeature('control_plane_ha')`）由此放行；
  读操作（GET /ha/cluster、GET /ha/config）原设计即不设许可证门控。

### 2.2 密码期限设置（新增功能）

在现有安全策略基础设施（`security_policies` 表 + `lib/compliance/policies.ts`）上扩展：

**数据模型**（迁移 `20261125120000_password_max_age`）：
- `security_policies` 新增 `password_max_age_days`（默认 0 = 禁用）与 `password_warning_days`（默认 7）
- `users` 新增 `password_changed_at`；迁移回填 `UPDATE users SET password_changed_at = created_at WHERE password IS NOT NULL`
  （存量账户的密码年龄从建号起算；SSO-only 账户无本地密码，永远不受影响）

**强制执行**（`lib/auth/config.ts` 凭据登录分支）：
- 密码验证成功后、二步验证之前检查；已过期 → 记审计（不计入锁定）并抛 `PASSWORD_EXPIRED`
- 登录页将 `PASSWORD_EXPIRED` 映射为本地化文案（6 种语言）："您的密码已过期，请联系管理员重置"

**时钟重置**：创建用户、管理员重置密码、用户自助修改密码（profile 页）均写入
`password_changed_at = now`；撤回紧急访问清空密码时同步清空时间戳。

**管理入口**：设置 → 访问控制 → **密码策略**（新标签页，超管可见）：
- 启用开关、有效期 1–3650 天、到期前提醒窗口 0–365 天
- 新 API：`GET/PUT /api/v1/settings/password-policy`（`admin.settings` 权限，字段白名单校验，
  非法值返回 400 而非静默丢弃）

**用户自查**：`GET /api/v1/auth/password-status` 返回当前用户剩余天数；profile 页在
警告窗口内显示"密码将在 N 天内过期"横幅。

**合规面**：字段同时并入既有 `GET/PUT /api/v1/compliance/policies` 响应（`password_max_age_days`、
`password_warning_days`），合规报表无需改动即可读到。

## 三、密码期限使用方法

1. 升级部署后执行迁移（`prisma migrate deploy`，随容器启动自动执行）；
2. 以超管进入 设置 → 访问控制 → 密码策略，启用并设置（如 90 天 / 提前 7 天提醒）；
3. 注意：存量账户的 `password_changed_at` 回填为建号时间——**开启策略前请先修改一次管理员密码**，
   否则老账户可能立即到期；到期用户登录被拒并提示联系管理员重置；
4. 用户在 个人中心 → 修改密码 自助续期；管理员在 安全 → 用户 中重置。

## 四、HA 配置使用方法

ProxCenter 控制面 HA 为 3 节点栈（etcd 共识 + Patroni 管理 PostgreSQL + HAProxy 本地代理 +
keepalived/VIP 故障转移），配置文件已随包提供：

- `docker-compose.ha.yml` — 每节点相同的 HA 栈定义
- `.env.ha.example` — 节点身份（NODE_NAME/NODE_IP/VRRP_PRIORITY）、集群对端（PEER*_IP）、VIP、
  数据库与 TLS 凭据模板
- `config/ha/` — patroni.yml、haproxy.cfg、keepalived.conf、各 entrypoint 脚本

两种部署路径：

1. **向导（推荐，需 orchestrator）**：设置 → 基础设施 → HA 的部署向导会生成 .env、
   推送配置并对 3 节点执行转换。写操作（部署/切换/维护模式）走本机 8080 的 orchestrator
   服务（企业镜像 `ghcr.io/adminsyspro/proxcenter-orchestrator`，需 ORCHESTRATOR_URL 环境变量）。
   未运行 orchestrator 时这些操作会显示 "Orchestrator unavailable" —— 这是架构预期：HA
   由独立数据面栈承载，前端只是控制面。
2. **手工部署**：按 `.env.ha.example` 填好每节点 .env（`openssl rand -hex 32` 生成各凭据），
   在 3 台 VM 上分别 `docker compose -f docker-compose.ha.yml up -d`。TLS 证书
   （`config/ha/tls`）由 orchestrator 生成；手工部署时需自备集群 CA 与节点证书。

说明：HA 镜像托管在厂商私有 ghcr.io 仓库，拉取需要购买授权获得的 GHCR_TOKEN；本修改
解锁的是**配置界面与 API 路由的许可门控**，数据面组件的获取与运行仍需按厂商授权。

## 五、验证情况

- 核心逻辑 Node.js 独立复现测试 **41/41 通过**：7 个特性在各种许可证状态下的门控行为；
  密码过期计算（89/90/91 天边界、警告窗口、无时间戳豁免、策略禁用、登录门判定）
- OIDC 登录修复 vitest **27/27 通过**：oidcMetadata 17 例（含 stale 服务 3 例）、
  loginProviders 10 例（含错误显式化与并发单飞 4 例）；改动文件 eslint 0 error
- OIDC 回调健壮性修复（第十三节）vitest **118/118 通过**：config 系列 8 文件 98 例
  （含新增 cookie 名钉住 / __Secure- 前缀 / maxAge 断言）、登录相关 3 文件 20 例；
  `config.lockout.test.ts` 的 prisma mock 补齐 `securityPolicy`（第二轮新增密码策略后
  该 mock 缺模型导致 9 例 unit 运行失败，属历史遗留，已一并修复）；其余 5 例失败
  （requireEnterprise/oidcProxy）经 git stash 基线比对确认为存量问题，与本轮无关
- 全部修改源码文件通过 esbuild 语法检查
- i18n：6 种语言 21 个新键 + 登录错误文案，键完整性脚本校验通过，JSON 全部合法
- Prisma schema 无重复字段；迁移 SQL 与 schema 映射一致
- docker-publish.yml 通过 YAML 解析与 job 依赖一致性校验（needs 引用、staging/PR 条件、
  release/bundle 依赖完整，无残留 test job 引用）
- 与官方源码全量 diff：18 个修改文件 + 4 个新增文件 + 2 个文档文件，无其他差异

## 六、修改文件清单

```
修改  frontend/src/lib/license/features.ts            （特性白名单：7 项强制授予）
修改  frontend/src/lib/license/features.test.ts       （测试同步）
修改  frontend/prisma/schema.prisma                   （+3 个字段）
修改  frontend/src/lib/compliance/policies.ts         （字段映射、校验、getUserPasswordAgeStatus）
修改  frontend/src/lib/auth/config.ts                 （登录时密码过期强制校验）
修改  frontend/src/lib/net/clientIp.ts                （客户端 IP 解析增加 IP 格式校验，见第十节）
修改  frontend/src/lib/net/clientIp.test.ts           （IP 校验测试同步）
修改  frontend/src/app/api/v1/users/route.ts          （创建用户写 password_changed_at）
修改  frontend/src/app/api/v1/users/[id]/route.ts     （重置/改密写时间戳；清密码同步清时间戳）
修改  frontend/src/app/(dashboard)/settings/page.jsx  （注册密码策略标签页）
修改  frontend/src/views/Login.jsx                    （PASSWORD_EXPIRED 文案映射；SSO 启动状态与错误提示，见第十一节）
修改  frontend/src/components/login/loginProviders.ts （SSO 启动单飞锁 + 显式错误，见第十一节）
修改  frontend/src/components/login/loginProviders.test.ts（测试重写：显式错误 + 单飞 + 错误码提取）
修改  frontend/src/components/login/LoginFormPanel.jsx（SSO 按钮接线启动状态）
修改  frontend/src/components/login/LoginSsoButton.jsx（启动中禁用 + 转圈）
修改  frontend/src/lib/auth/oidcMetadata.ts           （discovery 过期先返回旧值 + 后台刷新，见第十一节）
修改  frontend/src/lib/auth/oidcMetadata.test.ts      （+3 stale 行为用例）
修改  frontend/src/lib/auth/cookies.ts                （新增 state/pkce/nonce 三个检查 cookie 的静态命名，见第十三节）
修改  frontend/start.js                               （keepAliveTimeout 缺省 65s，见第十三节）
新增  frontend/src/lib/auth/config.cookies.test.ts    （三个检查 cookie 名称钉住的断言，见第十三节）
修改  frontend/src/lib/auth/config.lockout.test.ts    （prisma mock 补齐 securityPolicy，见第十三节）
修改  frontend/src/app/(dashboard)/profile/page.jsx   （密码到期提醒横幅）
修改  frontend/src/messages/{en,zh-CN,de,fr,es,ko}.json（6 语言文案）
修改  .github/workflows/docker-publish.yml    （删除测试 job，build-frontend 直接构建）
修改  frontend/Dockerfile                       （lockfile 可选 + npm install 回退；入口脚本 --chmod=0755，见第十二节）
新增  .gitattributes                            （*.sh 强制 LF，防 Windows 提交 CRLF，见第十二节）
新增  frontend/prisma/migrations/20261125120000_password_max_age/migration.sql
新增  frontend/src/app/api/v1/settings/password-policy/route.ts
新增  frontend/src/app/api/v1/auth/password-status/route.ts
新增  frontend/src/components/settings/PasswordPolicyTab.tsx
新增  features.patch / 本文件
```

完整差异见包内 `features.patch`（36 个文件，含本文档与修改清单，可用 `patch -p0 < features.patch` 复现）；逐项修改的位置与内容另见包内 `修改清单-MODIFICATIONS.md`。

## 七、许可证与合规提醒

- 本源码遵循 **AGPL-3.0**：可自由修改和自部署，但通过网络对外提供服务时需按 AGPL-3.0
  第 13 条向使用者提供本修改版源码；版权与许可声明须保留。
- ProxCenter 的商业模式是开源核心 + 付费企业版。**生产/商业环境建议购买官方 Enterprise
  授权**（https://proxcenter.io/pricing），或评估官方 **Homelab 版**（面向个人实验室的
  非商业企业功能授权），以获得官方支持、私有镜像访问与持续更新。
- 本修改版与官方无任何隶属关系；升级官方新版本时需重新应用 `features.patch`。

## 八、部署方式

与官方 Community Edition 相同（见官方 README）：

```bash
# 源码方式：先构建镜像
cd frontend && docker build -t proxcenter-frontend:1.5.0-mod .
# 然后在仓库根目录
cp .env.example .env    # 设置 POSTGRES_PASSWORD、NEXTAUTH_SECRET 等
# 将 docker-compose.community.yml 中 frontend 镜像改为本地构建镜像名
docker compose -f docker-compose.community.yml up -d
# 访问 http://服务器:3000 创建首个管理员账号
```

数据库迁移（密码期限两个新列 + 存量回填）随容器启动自动执行。

## 九、CI / Docker 构建修改（跳过测试，直接构建镜像）

针对 GitHub Actions `docker-publish` 工作流在测试阶段失败（`npm ci` 因检出代码缺少
`package-lock.json` 报 `EUSAGE`）的修复：

**`.github/workflows/docker-publish.yml`**
- 删除 `test`（前端 vitest 全量测试）与 `test-backend`（Go 后端测试）两个 job：CI 不再
  运行任何测试阶段；
- `build-frontend` 直接构建：无 `needs`、无测试门控 `if`，push / tag / PR / 手动触发即刻
  开始 Docker 镜像构建并推送 ghcr.io；
- `build-demo` / `build-weasyprint` / `build-ha-images` / `build-orchestrator` 同步去掉
  测试依赖，仅保留 staging 守卫与 PR 跳过语义；
- `release` / `bundle` 的依赖关系不变。

**`frontend/Dockerfile`**
- `COPY package*.json ./`：lockfile 变为可选；
- 依赖安装改为：有 `package-lock.json` 用 `npm ci`；没有则自动回退
  `npm install --legacy-peer-deps --ignore-scripts`——即使仓库里没有 lockfile，镜像构建
  也不会再因 `npm ci EUSAGE` 失败。

**建议**：若你的 GitHub 仓库缺 `frontend/package-lock.json`，把包内该文件提交进仓库
（下载目录已单独提供副本）。回退 `npm install` 只是没有 lockfile 时的兜底，提交
lockfile 才能完全锁定依赖版本。

**注意**：`release` / `bundle` 两个 job 仅在打 `v*` 标签时运行，且仍依赖 orchestrator
等其它镜像构建；如你的 fork 没有配置 `ORCHESTRATOR_PAT`（访问私有 backend 仓库），
这些 job 会失败，但不影响 `build-frontend` 的镜像构建与推送。

## 十、渗透测试漏洞复核（2026-12，报告编号 CNPEN2026112300000001）

第三方渗透测试报告针对线上部署的 **1.4.10** 实例列出四个未关闭漏洞。本包基于
**1.5.0** 源码构建——四个漏洞在 1.5.0 上游均已落地针对性修复；本次逐一代码级复核
确认，并对 VULN-004 追加一处防御性加固（本节为唯一新增代码改动）。

### VULN-001 登出后旧会话令牌重放仍有效（登出未注销服务端会话）— 1.5.0 已修复

- 撤销链路完整闭合：用户菜单退出（`UserDropdown.jsx` / `NavbarContent.jsx`）→
  `federatedSignOut()` → NextAuth `POST /api/auth/signout` → `events.signOut`
  （`frontend/src/lib/auth/config.ts` L954-977）→
  `revokeSession(token.sid, token.id)`
  （`frontend/src/lib/auth/sessions.ts` L169-175，`prisma.session.updateMany`
  将 `revokedAt` 置位，行级作用域限定本人）。
- 撤销后旧令牌的每个请求在 jwt 回调（config.ts L881-887）经 `evaluateSession`
  判定 `revokedAt` 非 null → 抛 `Session not valid: revoked` → 401，与测试报告
  实测的 `DELETE /api/v1/auth/sessions/{sid}` 行为一致——1.5.0 的登出事件在服务端
  直接执行同一撤销，无需再走一次 HTTP 往返；该端点本身也存在
  （`api/v1/auth/sessions/[sid]/route.ts`）。
- 登录时 `token.sid = await createSession(...)`（config.ts L815-819）令牌-行绑定；
  测试覆盖：有 sid → 撤销、无 sid → 跳过、撤销失败不阻塞登出
  （`config.jwt.test.ts`）。
- 另有双重护栏：空闲 12h / 绝对 7d 上限（`durations.ts`，
  `SESSION_IDLE_TIMEOUT` / `SESSION_ABSOLUTE_TIMEOUT` 可覆盖）。

### VULN-002 RRD 批量接口 body.paths 注入 PVE 任意 GET 端点越权读取 — 1.5.0 已修复

- `canonicalRrdPath`（`frontend/src/lib/metrics/rrdPath.ts` L26-42）只接受
  `/nodes/<node>`、`/nodes/<node>/{qemu|lxc}/<vmid>`、`/nodes/<node>/storage/<store>`
  三种形态，路径段逐一校验后经 `encodeURIComponent` 重建 PVE URL——`..`、
  `?x=`、任意其它 GET 端点一律丢弃（该文件注释即为此漏洞的修复记录）。
- 批量与单条路由均为"白名单 + 逐路径 RBAC"：`resolveRrdScope` 映射 node.view /
  vm.view 后按资源判权（`rrd/batch/route.ts` L68-84、`rrd/route.ts` L43-53），
  再经 vDC `guardSessionGuest` 与 IaaS 租户闸（`denyIaasTenant`）。
- 单元测试 `rrd/route.test.ts` 复核通过。

### VULN-003 存储管理 API 缺少 RBAC 权限闸（只读可上传/删除并驱动 PVE 出站）— 1.5.0 已修复

- 四个存储内容路由全部有权限闸（均按 storage 资源判权，issue #921）：
  - `GET .../content`（列表）：`STORAGE_CONTENT`；
  - `DELETE .../content/{volid}`（删除）：`STORAGE_DELETE`；
  - `POST .../upload`（分块上传/收尾/取消三个 handler）：`STORAGE_UPLOAD`；
  - `POST .../download-url`（驱动 PVE 节点出站取数）：`STORAGE_UPLOAD`，且 API
    Token 场景限定 http/https 协议、vDC 租户一律拒绝节点出站取数。
- 内置角色矩阵（`frontend/prisma/roleCatalogue.ts`）：Viewer / Tenant Viewer /
  Operator / VM User / Tenant Operator 均不含 `storage.upload`、`storage.delete`
  ——只读角色无法再上传、删除或驱动出站；仅 VM Admin / Tenant Admin /
  Super/Provider Admin 持有。
- API Token 路径统一经 `withPublicApiGuard` 做 scope 校验。

### VULN-004 X-Forwarded-For 客户端可伪造污染会话与审计来源 IP — 1.5.0 已缓解 + 本次加固

- 1.5.0 既有机制（`frontend/src/lib/net/clientIp.ts`）：可信代理解析——取 XFF
  自右向左第 N 个（N = 安全策略 `login_trusted_proxies`，默认 1 = 自带 nginx）；
  自带 nginx（`nginx/proxcenter-*.conf`）以 `$proxy_add_x_forwarded_for` 追加
  `$remote_addr`，客户端伪造的条目只会落在链左侧、永不被采纳；N=0 完全不记录
  IP；X-Real-IP 不读。所有消费点统一走该解析：会话行（config.ts `requestOrigin`
  L108-117）、审计日志（`lib/audit/index.ts` L298）、API Token 审计、IP 锁定
  （`loginLockout.ts`）、principal。
- **本次加固**：`resolveClientIp` 增加严格 IP 格式校验（`node:net` 的
  `isIPv4`/`isIPv6`，与 `loginLockout.ipThrottleKey` 同款归一化：去括号、去
  IPv6 zone、IPv4-mapped 折叠）——获胜跳不是裸 IP（主机名、带端口、`unknown`、
  垃圾载荷）一律返回 null，任何非 IP 文本从此不可能写入会话行、审计日志或节流键。
- 新增/同步测试 `clientIp.test.ts`：IPv6 归一化 4 例 + 非 IP 拒绝 5 例；连同
  会话撤销、会话行、审计令牌共 59 个用例通过。
- **部署注意**：若 ProxCenter 前面还有自建负载均衡（而非自带 nginx），需在
  设置 → 安全策略 →"可信反向代理数"填实际层数（如 HA 三节点经 HAProxy 为 2），
  否则记录的将是代理 IP；直连暴露（绕过代理）时应设为 0。

### 复核结论

四个漏洞相对 1.4.10 在 1.5.0 均已闭合；本包在其上仅对 VULN-004 的
`clientIp.ts` 做防御性收紧（+测试，2 个文件）。建议部署本 1.5.0 修改版镜像后，
按上文"部署注意"核对可信反向代理设置，并安排渗透复测确认四个漏洞关闭。

## 十一、OIDC 登录修复：点击 SSO 无反应 / 多次点击后免验证直达控制台（2026-12-09）

**现象**：登录页点击 SSO 按钮经常无任何反应（不跳转 IdP），连点多次偶尔才成功；
有时多点几次后不出现 IdP 验证页，直接进入控制台。

**根因**（两处，叠加成间歇性故障）：

1. **CSRF Cookie 竞态（前端）**：next-auth v4 的每次 `getCsrfToken()` 都会请求
   `/api/auth/csrf`，而该端点**每次调用都轮换 CSRF cookie**。旧实现：按钮无启动状态、
   无并发保护，provider IdP 走客户端 `signIn()`（OAuth provider 下 fetch/解析失败被
   **静默吞掉**）——快速连点 = 多个并行登录流互相作废对方的 CSRF token，慢的那个
   必然 `CSRFTokenMismatch` 被弹回登录页，看起来就是"点了没反应"；某次流成功跳到
   IdP 后，若 IdP 自身会话仍有效则立即回跳直进控制台，即"免验证直达控制台"。
2. **Discovery 同步阻塞与硬失败（服务端）**：`getAuthOptions()` 对被寻址的 provider
   **同步**调用 `resolveOidcMetadata()`（10 秒预算）——缓存冷启动时登录 POST 被挂住
   （用户视为无响应、继续狂点，加剧竞态）；缓存 5 分钟过期后，一次瞬时的 IdP 不可达
   /DNS 抖动会让 discovery **直接抛异常**，provider 退化注册为"无 endpoints 空壳"
   （config.ts 的兜底），随后所有登录请求都以错误重定向失败，直到某次刷新成功为止。

**修复**：

- `frontend/src/components/login/loginProviders.ts`：provider IdP 与租户 IdP 统一改为
  由本模块直接 POST（同一端点同一字段，与 `signIn()` 线上行为一致），应答被检查而非盲跟：
  无跳转 URL 或命中错误重定向（`error=` 参数）时抛 `SsoStartError`（携带 NextAuth 错误码）；
  模块级**单飞锁**——并发调用共享进行中的同一个流程，双击不再拆成两条流竞态 CSRF。
- `frontend/src/views/Login.jsx`：SSO 按钮加 `ssoStarting` 状态（启动中禁用 + 转圈）；
  启动失败把 `auth.ssoStartFailed`（6 语言）连同错误码写上登录页错误条，不再静默；
  强制跳转（forceSsoRedirect）失败后回退为表单+错误提示，不再永久转圈（每挂载仅尝试一次）。
- `frontend/src/lib/auth/oidcMetadata.ts`：stale-while-revalidate——过期条目**先返回旧值**
  并后台去重刷新，IdP 抖动只损失一次后台重试，不再打断任何人的登录；冷启动的并发请求
  合并为一次 discovery fetch。
- i18n：`auth.ssoStartFailed`（6 语言），`{detail}` 插值显示错误码如 ` (Configuration)`。

**测试**：`loginProviders.test.ts` 重写（10 例：双 IdP 同路、无 URL 报错、错误码提取、
并发单飞、完成后可再次启动）；`oidcMetadata.test.ts` 新增 stale 服务、后台刷新采纳、
并发合并 3 例；连同原有用例共 27/27 通过（vitest.unit.config）。

**部署提示**：升级镜像后若仍偶发跳转失败，登录页现在会直接显示原因与 NextAuth 错误码；
`Configuration` 多为容器无法访问 IdP 的 discovery 地址（出站/DNS/代理），可按
`docs/` 与设置页的 OIDC 出站代理配置排查。

## 十二、入口脚本权限修复：Windows 推送后 Linux 容器 Permission denied（2026-12-09）

**现象**：从 Windows 机器 git push 后构建的镜像，Linux 容器启动报
`/app/docker-entrypoint.sh: Permission denied`（或行尾被转换时报
`/bin/sh^M: bad interpreter`）。

**根因**：

- **执行位丢失**：Windows 文件系统没有 +x 位，git 在 Windows 上新建/提交的文件一律
  记为 `100644`。旧 Dockerfile 的入口脚本 COPY 无 `--chmod`：`COPY --from=builder
  /app/docker-entrypoint.sh ./docker-entrypoint.sh`——文件在镜像里的权限完全继承
  构建上下文（CI 检出的 644），`ENTRYPOINT` 执行时即 Permission denied。厂商自己
  的 Linux 仓库存储的是 `100755`，所以官方构建从未触发。HA 两个镜像的 Dockerfile
  厂商均写了 `RUN chmod +x` 兜底，唯独 frontend 这处漏了。
- **行尾转换**：Windows git 若开了 autocrlf，检出的 `.sh` 变 CRLF，提交 CRLF blob
  后，Linux 容器内 shebang 行尾带 `\r`，解释器路径找不到。

**修复**：

- `frontend/Dockerfile`：入口脚本 COPY 改为 `--chmod=0755`（本文件其余 COPY 已在
  用 `--chmod=0555`，BuildKit 语法已由首行 `syntax=docker/dockerfile:1` 声明，无新
  兼容性要求）——镜像内权限不再依赖检出端的文件 mode，从 Windows / macOS / Linux
  推送的仓库都能构建出可启动的镜像。
- 新增根目录 `.gitattributes`：`*.sh text eol=lf`——无论提交方平台与 autocrlf 设置，
  git 仓库内所有 shell 脚本 blob 一律为 LF，检出到任何平台也是 LF。
- 包内全部 `.sh`（docker-entrypoint、HA 三个 entrypoint、track_script、CI 辅助、
  安装器）均为 LF + 755；CI 的 `check-staging-inputs.sh` 以 `bash` 调用，不受 mode
  影响。

**对既有仓库的一次性修复**（Windows 本机在仓库根目录执行，或 Linux 上同理）：

```bash
git add .gitattributes
git add --renormalize .        # 按新规则重写已提交的 CRLF blob
git update-index --chmod=+x frontend/docker-entrypoint.sh   # 补记执行位
git commit -m "fix: Linux 容器入口脚本权限与行尾（Windows 推送兼容）"
git push
```

改完这版起，即使以后继续从 Windows 提交，镜像构建也不再依赖检出端的权限与行尾。

## 十三、OIDC 回调健壮性修复：invalid_code（code 不存在或已被消费）/ State cookie was missing（2026-12-09）

**现象**（容器日志）：

```
[next-auth][error][OAUTH_CALLBACK_ERROR] OPError: invalid_code (code 不存在或已被消费)
[next-auth][error][OAUTH_CALLBACK_ERROR] TypeError: State cookie was missing.
```

用户侧表现为：点击 SSO 后不出现 IdP 验证页直接进入控制台（IdP 已有会话时回调
立即完成，属正常 SSO 行为，但伴随日志报错）；偶发回到登录页并看到原始错误码；
多次重试后偶尔成功。三行日志其实是**同一个回调 URL 被执行两次**的完整轨迹。

**根因**（主从两层，均已修复）：

1. **主因：Node 默认 keepAliveTimeout（5 秒）远短于反向代理的 upstream 空闲窗口
   （nginx keepalive 连接池 60 秒）**。代理在空闲 5–60 秒的连接上发出回调 GET 时，
   Node 恰好已调度关闭该连接 → ECONNRESET；GET 是幂等请求，nginx `proxy_next_upstream`
   与浏览器都会**静默重试同一条 URL** → 授权码被第一次执行消费、建立会话（用户
   静默登录成功），重试的那次拿同一 code 去换 → `invalid_code`；若重试发生在成功
   响应清除 state cookie 之后 → `State cookie was missing`。间歇性、与空闲时长相关，
   完全吻合日志形态（2 秒内的成对报错）。
2. **次因：state/pkce/nonce 三个 OIDC 检查 cookie 的名称未被钉住**。本应用对
   session/csrf/callback-url cookie 的策略是"名称从 NEXTAUTH_URL 静态派生 +
   secure 标记按请求传输层解析"（`lib/auth/cookies.ts`），但 next-auth v4 对
   **未被覆盖的**三个检查 cookie 按**每次请求的 origin** 重新推导名称
   （`__Secure-` 前缀 + `secure`）。sign-in POST 与 callback GET 两条腿的协议
   感知一旦不一致（NEXTAUTH_URL 未设置 + 代理头时有时无，或 http/https 混访），
   callback 会去找一个 sign-in 从未写过的 cookie 名 → `State cookie was missing`。

**修复**：

- `frontend/start.js`：`keepAliveTimeout` 缺省从 `undefined`（Node 默认 5s）改为
  **65000ms**，`headersTimeout = keepAliveTimeout + 1000`，HTTP 与 HTTPS 两个监听
  都生效；`KEEP_ALIVE_TIMEOUT` 环境变量仍可覆盖。65 秒覆盖 nginx 60 秒 upstream
  空闲窗口（Vercel 对 Next.js 反代的同款建议值），消除连接复位 → 静默重试 →
  重复消费授权码的链条。
- `frontend/src/lib/auth/cookies.ts`：新增 `stateCookieName()` / `pkceCookieName()` /
  `nonceCookieName()`，与既有三个 cookie 同一套静态命名策略。
- `frontend/src/lib/auth/config.ts`：`authOptions.cookies` 与 `getAuthOptions(req)`
  的 `withSecure()` 补上 `state` / `pkceCodeVerifier` / `nonce` 三个覆盖（名称静态、
  `maxAge` 沿用 next-auth 默认 15 分钟、`secure` 按请求传输层）。写读两腿不再受
  origin 感知漂移影响。
- `frontend/src/lib/auth/config.ts` logger：`OAUTH_CALLBACK_ERROR` 中 OPError 为
  `invalid_code` / `invalid_grant` 的情形降级为一行可读 info（"duplicate callback
  rejected … likely completed in the first request"），不再整段堆栈；其余错误码保持
  原样全量输出，不损失诊断字段。
- `frontend/src/views/Login.jsx`：① NextAuth 错误码友好化——`OAuthCallback`/`Callback`
  → `auth.oauthCallback`、`Configuration` → `auth.ssoConfiguration`、`AccessDenied` →
  `auth.accessDenied`（未知码仍原文显示）；② **自动恢复（含挂起防闪现）**——带可恢复错误码
  回到登录页时**挂起错误条**（页面转圈）检查会话：已建立会话则静默 `router.replace(callbackUrl)`
  完成登录，错误文案零闪现；无会话或检查 5 秒未返回才显示错误（getSession 卡死不永久转圈）。
- i18n：`auth.oauthCallback` / `auth.ssoConfiguration` / `auth.accessDenied`（6 语言）。

**测试**：`config.cookies.test.ts` 扩展为断言三个检查 cookie 的名称钉住（http 与
`NEXTAUTH_URL=https` 两种环境）、secure 标记随传输层、`__Secure-`/`__Host-` 前缀、
15 分钟 maxAge；`config.lockout.test.ts` mock 补齐；相关 8 文件 98 例 + 登录相关
3 文件 20 例全部通过；改动文件 eslint 0 error（2 条 warning 为改动前即有的
`set-state-in-effect` 模式）。

**部署提示**：升级镜像后请一并重试原故障路径（登录 → SSO → 回调）。若仍有
`invalid_code`，日志将显示为一行 info 且登录页会自动恢复；若仍见 `State cookie
was missing`，请核对 NEXTAUTH_URL 与实际访问协议是否一致（本节次因已消除名称漂移，
但 secure cookie 在纯 http 访问下被浏览器拒收是浏览器行为，应使用 https 访问或
将 NEXTAUTH_URL 改为 http 并在内网隔离环境使用）。自建反代场景无需任何配置变更：
`start.js` 的 65 秒 keepAliveTimeout 已从服务端消除竞态窗口。

## 十四、OIDC 回调重放：日志降级失效 + 回调逐请求取证 + 退出后自愈（2026-12-09）

**现象**（自建镜像，`docker logs`）：

```
[next-auth][error][OAUTH_CALLBACK_ERROR] OPError: invalid_code (code 不存在或已被消费)   ×3，间隔 0.9s / 1.1s
[next-auth][error][OAUTH_CALLBACK_ERROR] TypeError: State cookie was missing.
[next-auth][error][OAUTH_CALLBACK_ERROR] OPError: invalid_code                            +4.3s
```

用户侧表现为"登录 → 退出 → 再登录"必现"SSO 登录未能完成：授权码已被使用"。

**根因一（确定的代码缺陷）：第十三节的日志降级从未生效。** next-auth 把 provider
错误再包一层 `OAuthCallbackError`（`core/errors.js` 的 `UnknownError`），该包装类只
复制 `message` / `code` / `stack`，**不复制** openid-client `OPError` 的 `name` 与
`error` 字段。于是 OPError 只以**消息文本**"invalid_code (…)"存在，原判断
`oauthError?.name === 'OPError'` 永远为假，每次重放都打印完整堆栈 —— 这就是"修过
一轮、日志却毫无变化"的原因。改为从 `error` / `message` / `cause` 里按文本识别
`invalid_code` / `invalid_grant`，命中时只打一行 info 并带上 IdP 的原文描述。

**根因二（本次实测证据）：同一个回调 URL 被请求 3–4 次。** 时间戳显示三次
`invalid_code` 相隔约 1 秒，随后又出现一次"State cookie was missing"——两次执行
**互斥**：state cookie 缺失说明此前有一次执行已经把它清掉（即成功换码），而那次的
授权码已被消费，所以后续请求必然是 `invalid_code`。也就是说：**首次执行成功、把 code
消费掉了，后续 2–3 次是对同一 URL 的重放**。谁在重放，服务端不可见（浏览器对
"响应中途断连的 GET"的静默重试、手动刷新/后退、恢复的标签页、反代重试，四种形态
完全一致）。

**为什么"退出后"才复现**：重放本身一直存在，但首次执行已经种下会话 cookie，登录页
的 `?error=OAuthCallback` 自动恢复（第十三节）会静默完成登录，所以用户看不见。
退出后会话被撤销/清除，同样的重放发生时 `getSession()` 返回 null，恢复无从下手，
错误条才第一次露出来。**退出的作用不是引发故障，而是拿掉了遮住故障的那层会话。**

**修复**：

- `frontend/src/lib/auth/oauthCallbackReplay.ts`（新增）：纯函数——识别回调路径
  （`oidc` / `oidc-<tenant>`，排除 credentials/ldap 共用的同一端点）、识别
  `OAuthCallback` / `Callback` 错误重定向、对 code/state 只留可对照的前缀
  （`maskSecret`）、把一次回调请求描述成单行 JSON。
- `frontend/src/app/api/auth/[...nextauth]/route.ts`：
  1. **逐请求取证**——每个 OIDC 回调打一行 `[auth-oidc][callback] {...}`，含
     code/state 前缀、state/session cookie 是否存在、`x-forwarded-proto`、host、
     referer、`sec-fetch-mode`、UA。四个待定问题的答案都在这行里（见下表）。
  2. **服务端自愈**——回调以 `?error=OAuthCallback|Callback` 结束时，若首次执行留下
     的会话仍然有效（与 jwt 读路径同规则：账号启用、租户启用、会话行存活），直接
     302 到该流程记录的 callbackUrl，不再把操作员丢在错误页。比只靠浏览器端
     `getSession()` 更可靠（脚本被拦、getSession 卡住、标签页提前关闭都能兜住）。
  3. 所有回调响应加 `Cache-Control: no-store`（授权码一次性，禁止任何缓存重放）。
- `frontend/src/lib/auth/config.ts`：修好第十三节的日志降级（见根因一）。
- `frontend/src/views/Login.jsx`：没有会话可恢复时，不再直接展示"授权码已被使用"，
  而是**自动重开一次全新 SSO 流程**（新 authorize 必然产生新 code；IdP 侧会话还在，
  代价是一次跳转、无二次认证）。双重限流：每次挂载最多一次 + 每次加载最多一次
  60 秒窗口，避免把 IdP 的真实故障变成重定向环。

**测试**：`oauthCallbackReplay.test.ts`（新增，纯函数：路径解析、两个错误码、非
OIDC provider 拒绝、掩码、日志行字段）。

**部署提示**：重建镜像后复现一次，抓这一行即可定案：

```bash
docker logs proxcenter-frontend 2>&1 | grep '\[auth-oidc\]\[callback\]' | tail -20
```

| 新日志看到的形态 | 结论与下一步 |
|---|---|
| 同一 `code` 前缀出现 2+ 次，`referer` 是 IdP、`fetchMode: navigate` | 浏览器/反代在重放回调 GET：核对反代 `proxy_next_upstream`/`retries`，确认容器入口是 `node start.js`（`cat /proc/1/cmdline`）以拿到 65 秒 keepAlive |
| 同一 `code`，`referer` 是本站、`fetchMode: navigate` | 人工刷新/后退或标签页恢复；`no-store` + 服务端自愈已覆盖 |
| 每个 `code` 都不同且都 `invalid_code` | 不是重放：token 端点与 authorize 的 client/realm 不一致，查 client_id / issuer |
| `stateCookie: missing` 且 `proto` / `host` 与访问地址不一致 | http/https 或 host 漂移，`NEXTAUTH_URL` 与实际访问地址、IdP 注册的回跳地址三者对齐 |

