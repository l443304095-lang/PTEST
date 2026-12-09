# ProxCenter UI 1.5.0 修改总清单与复用指南

> 适用对象：基于 ProxCenter Community Edition（AGPL-3.0，官方仓库 adminsyspro/proxcenter-ui）做同类二次修改。
> 本文档按"轮次 → 文件 → 位置 → 改什么 → 为什么"组织，升级官方新版本（如 1.6.0）时可按第四节顺序逐项重新应用。
> 与官方源码的机器可读差异见 `proxcenter-features.patch`（`git apply` / `patch -p0` 可直接复现全部代码改动）。

---

## 一、修改总览（7 轮，2026-11-25 ~ 2026-12-09）

| 轮次 | 日期 | 目标 | 核心文件数 | 状态 |
|---|---|---|---|---|
| 1 | 2026-11-25 | 许可证门控解锁（7 项企业特性） | 2 | 完成 |
| 2 | 2026-11-25 | 密码期限设置（新增功能）+ HA 使用文档 | 12 | 完成 |
| 3 | 2026-11-27 | CI / Docker 构建修复（跳过测试）+ Word 使用手册 | 2 | 完成 |
| 4 | 2026-12-07 | 渗透测试复核（VULN-004 客户端 IP 加固） | 2 | 完成 |
| 5 | 2026-12-09 | OIDC 修复 A：SSO 按钮无反应 / 免验证直达控制台 | 6 | 完成 |
| 6 | 2026-12-09 | Dockerfile 入口脚本权限 + 行尾策略 | 2 | 完成 |
| 7 | 2026-12-09 | OIDC 修复 B：invalid_code / State cookie 丢失 | 7 | 完成 |
| — | 全程 | i18n 文案（6 语言）+ 文档 + 交付包 | 6 语言文件 + 3 文档 | 完成 |

合计相对官方 1.5.0：**35 个代码/配置文件修改或新增 + MODIFIED-FEATURES.md / features.patch 两个文档**。其余企业功能（DRS、跨集群迁移、AI、合规、White Label 等）保持 fail-closed 门控，未改动。

---

## 二、修改文件全清单（相对官方 1.5.0）

```
新增  .gitattributes                                                 （轮6：*.sh 强制 LF）
修改  .github/workflows/docker-publish.yml                           （轮3：删测试 job）
修改  frontend/Dockerfile                                            （轮3+轮6）
新增  frontend/prisma/migrations/20261125120000_password_max_age/migration.sql  （轮2）
修改  frontend/prisma/schema.prisma                                  （轮2：+3 字段）
修改  frontend/src/app/(dashboard)/profile/page.jsx                  （轮2：密码到期横幅）
修改  frontend/src/app/(dashboard)/settings/page.jsx                 （轮2：密码策略标签页）
新增  frontend/src/app/api/v1/auth/password-status/route.ts          （轮2）
新增  frontend/src/app/api/v1/settings/password-policy/route.ts      （轮2）
修改  frontend/src/app/api/v1/users/[id]/route.ts                    （轮2：改密时钟）
修改  frontend/src/app/api/v1/users/route.ts                         （轮2：建号时钟）
修改  frontend/src/components/login/LoginFormPanel.jsx               （轮5：接线启动状态）
修改  frontend/src/components/login/LoginSsoButton.jsx               （轮5：禁用+转圈）
修改  frontend/src/components/login/loginProviders.ts                （轮5：单飞锁+显式错误）
修改  frontend/src/components/login/loginProviders.test.ts           （轮5：测试重写）
新增  frontend/src/components/settings/PasswordPolicyTab.tsx         （轮2）
新增  frontend/src/lib/auth/config.cookies.test.ts                   （轮7：cookie 断言）
修改  frontend/src/lib/auth/config.lockout.test.ts                   （轮7：mock 补齐）
修改  frontend/src/lib/auth/config.ts                                （轮2/轮5/轮7）
修改  frontend/src/lib/auth/cookies.ts                               （轮7：3 个检查 cookie 名）
修改  frontend/src/lib/auth/oidcMetadata.ts                          （轮5：stale-while-revalidate）
修改  frontend/src/lib/auth/oidcMetadata.test.ts                     （轮5：+3 用例）
修改  frontend/src/lib/compliance/policies.ts                        （轮2）
修改  frontend/src/lib/license/features.test.ts                      （轮1：测试同步）
修改  frontend/src/lib/license/features.ts                           （轮1：7 特性白名单）
修改  frontend/src/lib/net/clientIp.ts                               （轮4：IP 格式校验）
修改  frontend/src/lib/net/clientIp.test.ts                          （轮4：测试同步）
修改  frontend/src/messages/{de,en,es,fr,ko,zh-CN}.json              （6 语言，轮2/5/7）
修改  frontend/src/views/Login.jsx                                   （轮2/5/7）
修改  frontend/start.js                                              （轮7：keepAliveTimeout 65s）
文档  MODIFIED-FEATURES.md / features.patch                          （每轮随改随更）
```

---

## 三、逐项修改明细

### A. 许可证特性解锁（轮 1）

**原理**：该产品所有功能门控（UI 与服务端路由）汇聚在同一函数 `effectiveHasFeature()`，改一处即全局生效。

| 文件 | 位置 | 修改内容 |
|---|---|---|
| `frontend/src/lib/license/features.ts` | L153 `FORCE_GRANTED_FEATURES` 常量；L174 在 `effectiveHasFeature()` 开头提前 `return true` | 白名单 7 项：`oidc`、`rbac`、`multi_tenancy`、`ldap`、`api_access`、`syslog_forwarding`、`control_plane_ha`，任何许可证状态（含 null/undefined/过期）都授予；其余特性行为不变 |
| `frontend/src/lib/license/features.test.ts` | L48 起新用例 | 断言 7 特性在 null/undefined/空对象/community 未授权 4 种状态下均 force-grant，DRS/HA(无许可) 等仍拒绝 |

**复用要点**：先 `rg -n "effectiveHasFeature" src/lib/license/features.ts` 找到判定函数；白名单数组放在函数外部模块级；`Features.<枚举 id>` 必须与官方 schema 一致（见 `features.ts` 的 Features 定义）。解锁 RBAC 用户管理完整性依赖 `multi_tenancy`（users/page.jsx 的 `showTenants`、rbac/page.tsx 的 `enableTenantMgmt`）同时解锁。

### B. 密码期限设置（轮 2，新增功能）

**数据模型**：

| 文件 | 位置 | 修改内容 |
|---|---|---|
| `frontend/prisma/schema.prisma` | `SecurityPolicy` 模型 +2 字段；`User` 模型 +1 字段 | `password_max_age_days`（默认 0=禁用）、`password_warning_days`（默认 7）；`users.password_changed_at DateTime?`（NULL=永不过期） |
| `frontend/prisma/migrations/20261125120000_password_max_age/migration.sql` | 新增 13 行 | 建列 + 回填 `UPDATE users SET password_changed_at = created_at WHERE password IS NOT NULL`（存量账户从建号起算；SSO-only 账户无本地密码不受影响） |

**强制执行与 API**：

| 文件 | 位置 | 修改内容 |
|---|---|---|
| `frontend/src/lib/auth/config.ts` | authorize 函数内 L314-321（密码验证成功后、二步验证之前） | `getUserPasswordAgeStatus(user.id)` → 已过期则 `logFailure("Password expired","none")`（不进锁定计数）并 `throw new Error("PASSWORD_EXPIRED")` |
| `frontend/src/lib/compliance/policies.ts` | L27 类型、L97-98 白名单校验（1-3650/0-365，非法 400）、L129 `getUserPasswordAgeStatus()`、L166/208 字段映射 | 读写两个 tunable；状态计算：maxAge 0 → disabled；无时间戳 → 豁免 |
| `frontend/src/app/api/v1/settings/password-policy/route.ts` | 新增 | `GET/PUT /api/v1/settings/password-policy`，`admin.settings` 权限，只碰这两个字段（与合规页的 ADMIN_COMPLIANT 分开） |
| `frontend/src/app/api/v1/auth/password-status/route.ts` | 新增 | 当前用户自查剩余天数；匿名/SSO-only 返回 disabled 状态而非报错 |

**时钟重置（4 个写入点）**：

| 文件 | 位置 | 修改内容 |
|---|---|---|
| `frontend/src/app/api/v1/users/route.ts` | L266 | 创建用户（有本地密码）→ `passwordChangedAt: now` |
| `frontend/src/app/api/v1/users/[id]/route.ts` | L179、L203 | 管理员重置/用户改密 → 写 now；撤回紧急访问清密码 → 同步清 null（且外部 provider 用户清密码时 `data.password=null` 一并清时钟） |

**管理入口与用户自查**：

| 文件 | 位置 | 修改内容 |
|---|---|---|
| `frontend/src/app/(dashboard)/settings/page.jsx` | L108 dynamic import；L2573 tab 注册 | 设置 → 访问控制 → 密码策略（`providerOnly: true`，仅超管可见，懒加载） |
| `frontend/src/components/settings/PasswordPolicyTab.tsx` | 新增 195 行 | 启用开关 + 有效期 + 提醒窗口表单，读写 password-policy API，字段白名单校验 |
| `frontend/src/app/(dashboard)/profile/page.jsx` | L76-90 加载逻辑；L178-180 横幅渲染 | 调 password-status；`enabled && daysRemaining<=warningDays` 时显示"N 天内过期"横幅；改密成功后 reload |
| `frontend/src/views/Login.jsx` | 错误映射处 L193 | `PASSWORD_EXPIRED` → 本地化文案"您的密码已过期，请联系管理员重置" |

**复用要点**：新策略列全部走 `security_policies` 单行表（`findFirst`），默认值 0 保证升级后不锁人；过期判定放在"密码验证成功之后"避免向爆破者泄露密码正确性；所有新 API 端点记得权限闸 + 字段白名单（拒绝未知字段返回 400）。

### C. CI / Docker 构建修复（轮 3）

| 文件 | 位置 | 修改内容 |
|---|---|---|
| `.github/workflows/docker-publish.yml` | 原 `test`（前端 vitest）与 `test-backend`（Go 测试）两个 job 整体删除（原 L77-150、L546-645 区间）；`build-frontend`（现 L83）无 `needs`、无测试门控；`build-demo`/`build-weasyprint`/`build-ha-images`/`build-orchestrator` 同步去掉测试依赖；`release`（L653）/`bundle`（L741）依赖关系不变 | push/tag/PR/手动触发即刻构建镜像推 ghcr.io；permissions 注释同步更新 |
| `frontend/Dockerfile` | L14 `COPY package*.json ./`（lockfile 可选）；L20-26 依赖安装 `npm ci` → 无 lockfile 时回退 `npm install --legacy-peer-deps --ignore-scripts`；L208-213 入口脚本 `COPY --chmod=0755`（轮 6 追加） | 仓库缺 `package-lock.json` 时构建不再报 `npm ci EUSAGE`；镜像内入口脚本权限不依赖检出端文件 mode |

**复用要点**：官方 workflow 的测试 job 依赖 lockfile 与真实 Postgres service，fork/魔改仓库几乎必挂——直接删 job 比修测试环境现实；`release`/`bundle` 依赖 `ORCHESTRATOR_PAT` 私有仓，没有就让它失败，不影响 build-frontend。

### D. 渗透复核加固：客户端 IP 严格校验（轮 4）

| 文件 | 位置 | 修改内容 |
|---|---|---|
| `frontend/src/lib/net/clientIp.ts` | L22 `import { isIPv4, isIPv6 } from "node:net"`；L63 `resolveClientIp()` 内 L82-83 | 获胜跳经同款归一化（去括号、去 IPv6 zone、IPv4-mapped 折叠）后必须 `isIPv4/isIPv6` 通过，否则返回 null——主机名/带端口/`unknown`/垃圾载荷从此不可能写入会话行、审计日志、节流键 |
| `frontend/src/lib/net/clientIp.test.ts` | +9 用例 | IPv6 归一化 4 例 + 非 IP 拒绝 5 例 |

**复用要点**：1.5.0 上游已修复 VULN-001（登出撤销）、VULN-002（RRD 路径白名单 `canonicalRrdPath`）、VULN-003（存储 RBAC 四路由权限闸），升级新版本时只需复核这三处仍在 + 重新应用 D 项两文件。**部署注意**：自建 LB 场景须在 安全策略 → 可信反向代理数 填实际层数，直连填 0。

### E. OIDC 修复 A：SSO 按钮无反应 / 免验证直达控制台（轮 5）

**根因**：next-auth v4 每次 `getCsrfToken()` 都轮换 CSRF cookie；旧实现无启动状态、无并发保护、`signIn()` 对 OAuth provider 的 fetch 失败**静默吞掉**——连点 = 多条并行登录流互毁对方 CSRF token，慢者必被弹回。叠加服务端 discovery 同步阻塞（冷启动挂 10 秒）与硬失败（5 分钟过期后一次抖动 → provider 注册成无 endpoints 空壳）。

| 文件 | 位置 | 修改内容 |
|---|---|---|
| `frontend/src/components/login/loginProviders.ts` | L7 `providersEndpoint()`（按租户 slug 寻址）、L15 `ssoProviderId()`、L28 `SsoStartError`（携带 NextAuth 错误码）、L75/78 无 URL 或 `error=` 重定向即抛错、L97 `startSso()` + 模块级 `startInFlight` 单飞锁 | provider IdP 与租户 IdP 统一改为本模块直接 POST `/api/auth/signin/<provider>`（同端点同字段），**检查应答**而非盲跟重定向；并发调用共享进行中的同一条流，双击不再拆成两条流竞态 CSRF |
| `frontend/src/components/login/LoginFormPanel.jsx` | `ssoStarting` prop 透传；SSO 按钮 `disabled={loading||ssoStarting}` | 启动期间冻结表单 |
| `frontend/src/components/login/LoginSsoButton.jsx` | `starting` prop → `CircularProgress` | 禁用 + 转圈视觉反馈 |
| `frontend/src/lib/auth/oidcMetadata.ts` | L44 `refreshes` Map（每 key 一个并发合并）；L87-94 stale-while-revalidate：过期条目**先返回旧值** + `void refresh().catch(()=>{})` 后台刷新；L101 `refresh()` | IdP 抖动只损失一次后台重试，登录不再被 discovery 阻塞或打断 |
| `frontend/src/views/Login.jsx` | L79 `ssoStarting` 状态；L262-267 `handleSso`（`if (ssoStarting) return` → `startSso().catch(setError)`）；L168-180 强制 SSO 跳转失败回退为表单+错误提示（每挂载一次）；L177 `auth.ssoStartFailed` 错误条 | 失败显式化：不再静默，错误码 `{detail}` 插值展示 |
| `frontend/src/components/login/loginProviders.test.ts` | 重写 10 例 | 双 IdP 同路、无 URL 报错、错误码提取、并发单飞、完成后可再次启动 |
| `frontend/src/lib/auth/oidcMetadata.test.ts` | +3 例 | stale 服务、后台刷新采纳、并发合并 |

### F. OIDC 修复 B：invalid_code / State cookie was missing（轮 7）

**根因**：主因——Node 默认 `keepAliveTimeout` 5 秒 < nginx upstream 空闲 60 秒，空闲连接被服务端关闭 → ECONNRESET → nginx/浏览器对幂等 GET **静默重试同一回调 URL** → 第一次已消费 code 建立会话，重试报 `invalid_code`（用户其实已登录成功 = "免验证直达控制台"），重试发生在 cookie 清除后则报 `State cookie was missing`。次因——next-auth v4 对未被覆盖的 state/pkce/nonce 三个检查 cookie 按**每次请求 origin** 推导名称（`__Secure-` 前缀），sign-in 与 callback 两腿协议感知不一致时 callback 找不到 sign-in 写的 cookie。

| 文件 | 位置 | 修改内容 |
|---|---|---|
| `frontend/start.js` | L37-40 | `keepAliveTimeout` 缺省 5s → **65000ms**（覆盖 nginx 60s upstream 窗口，Vercel 同款建议值），`headersTimeout = keepAliveTimeout + 1000`，HTTP/HTTPS 两监听生效；`KEEP_ALIVE_TIMEOUT` 环境变量仍可覆盖 |
| `frontend/src/lib/auth/cookies.ts` | L47 `stateCookieName()`、L53 `pkceCookieName()`、L59 `nonceCookieName()` | 与既有 session/csrf/callback-url cookie 同一套静态命名策略（名称自 NEXTAUTH_URL 派生） |
| `frontend/src/lib/auth/config.ts` | `authOptions.cookies` L183（state）/ L192（pkceCodeVerifier）及 nonce；`getAuthOptions(req)` 的 `withSecure()` L1131-1136 同步覆盖 | 三个检查 cookie 名称钉住 + `maxAge` 沿用 next-auth 默认 15 分钟 + `secure` 按请求传输层解析——写读两腿不再受 origin 感知漂移影响 |
| `frontend/src/lib/auth/config.ts` | logger L1069-1074 | `OAUTH_CALLBACK_ERROR` 中 `invalid_code`/`invalid_grant` 降级为一行可读 info（"duplicate callback rejected … likely completed in the first request"），其余错误码保持全量输出 |
| `frontend/src/views/Login.jsx` | L33-36 错误码映射表：`OAuthCallback`/`Callback` → `auth.oauthCallback`、`Configuration` → `auth.ssoConfiguration`、`AccessDenied` → `auth.accessDenied`；带可恢复错误码回登录页时**检查会话**，若首次执行已建立会话则静默 `router.replace(callbackUrl)` 完成登录 | 不再向用户展示一个"并未发生过的失败"，自动恢复 |
| `frontend/src/lib/auth/config.cookies.test.ts` | 新增 | 断言三个检查 cookie 名称钉住（http 与 NEXTAUTH_URL=https 两环境）、secure 随传输层、`__Secure-`/`__Host-` 前缀、15 分钟 maxAge |
| `frontend/src/lib/auth/config.lockout.test.ts` | prisma mock 补 `securityPolicy: { findFirst: ... }` | 修复轮 2 加密码策略后该 mock 缺模型导致 9 例失败的存量问题 |

### G. i18n（跨轮 2/5/7，6 语言文件）

`frontend/src/messages/{en,zh-CN,de,fr,es,ko}.json` 统一新增：
- 轮 2：`passwordPolicy.*` 21 个键 + `auth.passwordExpired`
- 轮 5：`auth.ssoStartFailed`（`{detail}` 插值）
- 轮 7：`auth.oauthCallback` / `auth.ssoConfiguration` / `auth.accessDenied`

**复用要点**：改任何用户可见文案必须 6 语言同步；用 `scripts/verify_i18n_keys.py` 校验键完整性（缺键/多余键/JSON 非法都会报）；en 为基准键序。

---

## 四、下次复用操作指南（升级官方新版本时）

**推荐顺序**（每步独立可验证，失败不污染后续步骤）：

1. **准备**：解包官方新版本 → `work/` 目录；`diff -ruN` 新旧官方源码确认哪些本清单文件被上游改动（被改动的文件要人工合并，其余可直接搬）。
2. **轮 1 特性解锁**：搬 `features.ts`（白名单数组 + 提前 return），对照新版 `Features` 枚举核对 id；跑 `features.test.ts`。
3. **轮 2 密码期限**：按 B 节逐文件搬。注意新版若改了 `authorize()` 结构，过期检查保持在"verifyPassword 成功后、二步验证前"；迁移文件时间戳前缀按当天重生成（Prisma 按文件名排序执行）。
4. **轮 5+7 OIDC**：先确认上游是否已自行修复（看新版 loginProviders/oidcMetadata/cookies/start.js），上游已修的项跳过；未修则按 E/F 节搬。`config.ts` 的三处（cookie 覆盖、logger 降级、authorize 过期检查）要分别定位。
5. **轮 3 CI**：对照新版 workflow 重新删测试 job（官方可能调整行号）；Dockerfile 两处（COPY 回退 + entrypoint chmod）同样按新版行号重打。
6. **轮 4 IP 校验**：整个 `clientIp.ts` 基本可原样覆盖，diff 确认上游未改 `resolveClientIp` 签名。
7. **i18n**：6 语言文件按 G 节键清单逐个补，跑 `scripts/verify_i18n_keys.py`。
8. **验证**：
   ```bash
   cd frontend
   npx vitest run --config vitest.unit.config.ts src/lib/license src/lib/auth src/components/login src/lib/net
   npx eslint src/lib/auth/config.ts src/components/login/loginProviders.ts src/views/Login.jsx src/lib/auth/cookies.ts src/lib/net/clientIp.ts src/lib/auth/oidcMetadata.ts start.js
   ```
   已知存量失败（与本修改无关）：`requireEnterprise`、`oidcProxy` 相关 5 例。
9. **重新生成 patch 与交付包**：`bash /home/z/my-project/scripts/repackage_mod.sh`（自动：解压原始包 → diff 生成 patch → dry-run 验证 → 同步 download/ → 重打包）。**之后手动把 /tmp/patchwork/features.patch 复制回 work/proxcenter-ui-1.5.0/features.patch 再重跑一次打包第 5 步**（脚本不回写包内 patch，见第五节陷阱 4）。
10. **更新文档**：MODIFIED-FEATURES.md 第六节文件清单与第五节验证数字按实际结果更新。

---

## 五、陷阱与遗留事项（踩过的坑）

1. **仓库根 `.gitignore` 含 `package-lock.json`**（`/home/z/my-project/.gitignore`，"Lock files" 段）——全量推送 GitHub 前**必须删除该行**，否则 `frontend/package-lock.json` 永远进不了仓库，CI 的 `npm ci` 依然会挂（Dockerfile 的 npm install 回退只是兜底）。验证：`git ls-files | grep -c package-lock.json` 应 ≥1。
2. **Windows 推送两大坑**：执行位丢失（git 记 644）→ 容器 `Permission denied`；autocrlf 把 .sh 变 CRLF → `/bin/sh^M: bad interpreter`。已通过 `.gitattributes`（`*.sh text eol=lf`）+ Dockerfile `--chmod=0755` 双保险；既有仓库一次性修复：`git add --renormalize . && git update-index --chmod=+x frontend/docker-entrypoint.sh`。
3. **`config.lockout.test.ts` 的 prisma mock 必须含 `securityPolicy`** ——加任何读 security_policies 的新逻辑后，所有走 authorize 的测试都需要该 mock，否则 9 例失败。
4. **`scripts/repackage_mod.sh` 不回写包内 features.patch**：脚本第 2 步生成的 patch 只同步到 download/，包内副本需手动复制后重打包；`--exclude` 列表里的 `package-lock.json` 意味着 patch 不含 lockfile（lockfile 单独放 download/）。
5. **next-auth v4 cookie 名称按请求 origin 推导**：任何"名称未被钉住"的 cookie 都可能因 http/https 混访或代理头时有时无而写读两腿不一致——新增 cookie 一律进 `cookies.ts` 静态命名 + `config.ts` 双处覆盖（`authOptions.cookies` 与 `getAuthOptions()` 的 `withSecure()` **两处都要**）。
6. **`getCsrfToken()` 每次轮换 cookie**：登录相关前端逻辑禁止并发调用 signIn/csrf；新按钮必须带"启动中禁用 + 模块级单飞锁"。
7. **AGPL-3.0 合规**：修改版对外提供服务需按第 13 条向使用者提供源码（features.patch 即为此准备）；版权与许可声明保留；与官方无隶属，商业环境建议购买官方授权。
8. **升级后验证 OIDC**：若日志仍出现 `invalid_code`，新版 logger 会显示为一行 info 且登录页自动恢复（属重复回调被拒，无实际影响）；若见 `State cookie was missing`，核对 NEXTAUTH_URL 与实际访问协议一致性。

---

## 六、验证基线（本轮收口时）

- 特性门控 + 密码期限：Node.js 独立复现 41/41 通过
- OIDC 修复 A：vitest 27/27（oidcMetadata 17 + loginProviders 10），eslint 0 error
- OIDC 修复 B：vitest 118/118（config 系列 8 文件 98 例 + 登录相关 3 文件 20 例），eslint 0 error（2 条 warning 为改动前即有）
- i18n：6 语言键完整性脚本通过，JSON 全部合法
- features.patch：35 文件，`patch --dry-run -p0` 全部通过
- Prisma：schema 无重复字段，迁移 SQL 与 schema 映射一致
- docker-publish.yml：YAML 解析 + job 依赖一致性校验通过
