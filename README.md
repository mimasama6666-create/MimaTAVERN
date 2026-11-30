# 咪嘛馆 · MimaTAVERN

咪嘛馆是一款独立的浏览器剧情与角色卡应用，支持本地使用与自行部署。请在使用前阅读授权条款。此仓库/交付包的内容不应被误认为全都由项目作者持有版权。

<!-- MIMA-LICENSE-SUMMARY-BEGIN -->
**版权与许可（2026-10-21 起适用的受许可版本）**：Copyright © 2026 mimasama6666-create。咪嘛馆核心代码为源码可见的限制性软件，并非 OSI 开源。允许成年人免费游玩、下载、本地安装及私人非商业修改；欢迎独立创作、非商业分享插件、主题、CSS、预设、角色卡及教程，独立作品版权仍属其作者。未经书面授权禁止转售/商业经营核心程序，或复制、改名、打包、重新发布咪嘛馆整体或实质性核心衍生版本；不得冒充作者或抹除授权声明。独立扩展本身的商业权利不等同于获得核心程序的商业授权。第三方素材/依赖仍遵循原有许可证，历史有效授权不追溯撤销。完整英文协议以根目录 [LICENSE](./LICENSE) 为准；[网页版/离线版查看](./license-view.html)。咪嘛馆仅供 18 岁及以上成年人使用，是前端而非模型，内容由用户与选定模型/提供商产生；制作者在法律允许范围内不对这些内容提供担保或承担由其生成所当然引起的责任。
<!-- MIMA-LICENSE-SUMMARY-END -->

## 安装与使用

**点击即玩（推荐）：** [打开咪嘛馆在线版](https://mimasama6666-create.github.io/MimaTAVERN/)。无需下载或自行部署；使用模型功能时，请在应用中配置自己的 API。

本项目的静态入口为 `index.html`。本地推荐使用可信的静态 HTTP 服务（例如在目录执行 `python -m http.server 8000`）并访问 `http://localhost:8000/`；无需后端服务。直接打开本地 HTML 的功能可受浏览器 file:// 安全策略限制。用户选择的模型 API/Provider 按各自配置和协议提供服务，软件不会自动提供模型额度。

## R48 · 2026年11月30日

修复仅正文导出边界、旧协议来源误配、回复计数及编号字段过度兼容；保留旧快照与用户资源。新会话不再生成私人角色字段，源码和 ZIP 校验各自独立，所有发布文件按实际出处及审核记录准入。

仓库替换包在根目录展开后包含全部运行文件、许可和发布工具；纯净生产包只包含静态运行文件、必要说明与许可。使用原部署地址覆盖文件以继续访问原浏览器资料。

## 玩家使用手册

第一次使用请打开网页右上角「功能 → 📖 玩家使用手册」；也可直接打开同目录的 [guide.html](./guide.html)，按“我想做什么”的目标选择零基础图文教程、搜索问题，并从教程快捷进入对应功能。手册离线可读，打开不调用模型、不读取私人剧情数据。

## 软件授权与扩展

- 核心程序受根目录 [LICENSE](./LICENSE) 约束。正式名称：MimaTAVERN Personal Use and Independent Extensions License v1.0（限制性 Source-Available，不是 OSI 开源）。
- 独立原创插件、主题、皮肤、CSS、预设、角色卡与教程受各自创作者权利保护；独立扩展可非商业分享，不得夹带或变相分发核心程序。独立扩展本身的商业权利与核心商业授权分开判断。
- 第三方代码和素材许可见 [SECURITY-AND-LICENSES.md](./SECURITY-AND-LICENSES.md)、`licenses/`、`vendor/`。上述第三方原授权不受自定义 LICENSE 替代或覆盖。
- 完整协议还可通过应用内「版权与许可」及 [license-view.html](./license-view.html) 查看，离线使用同样可查看。
- 仅限 18 岁及以上成年人，具体见 LICENSE 第 6 节。生成内容取决于用户和所选语言模型；使用者须遵守法律及模型服务条款。

## 正式发布约束（必须保留）

**单一真源：`LICENSE`。** 使用 `node scripts/verify-license.mjs .` 校验版权哈希、README 摘要、网页镜像和第三方许可，再用 `node scripts/package-release.mjs [目标.zip]` 生成完整生产发行包，最后执行 `node scripts/verify-release-archive.mjs [目标.zip]` 验证产物本身；打包器强制执行全部验证。

任何对 LICENSE 的正式变更必须由版权所有者明确批准、提升版本号、记录到 `LICENSE-CHANGELOG.md` 并更新 `license-policy.json` 与 `license-view.html`；单纯更新游戏版本不得替换许可。`.github/workflows/license-integrity.yml` 提供仓库中的同类检查。GitHub Pages 若仍使用直接发布分支，则 CI 失败**不一定能阻止网页部署**；必须在 GitHub 仓库保护规则或受控 Pages 工作流中设置该检查为发布门槛，才具备远端强制阻断。

GitHub 参考仓库：https://github.com/mimasama6666-create/MimaTAVERN 。请不要拿仓库旧版覆盖本地较新的完整生产母体。


## 独立资源与发布边界

个人角色、Persona、世界书、预设、状态栏、正则、CSS、协议、剧情、存档及 API 信息仅作为用户主动导入的独立资源存在。核心程序不得携带这些内容或针对它们的自动挂载与识别分支。发布检查只检查项目文件与 ZIP，不读取用户浏览器数据或限制独立导入。

仓库发布前运行 `node scripts/verify-repository.mjs` 和 `node scripts/verify-license.mjs .`；`node scripts/package-release.mjs ../MimaTAVERN-release.zip` 生成纯净生产包，`node scripts/verify-release-archive.mjs ../MimaTAVERN-release.zip` 校验最终包，`node scripts/package-repository.mjs ../MimaTAVERN-repository.zip` 生成完整仓库包。均无需安装依赖，使用 Node.js 22 或更新版本。

两份文件清单分别位于 `scripts/release-files.json` 与 `scripts/repository-files.json`。每个发布文件还须在 `scripts/public-resources.json` 记录实际出处、用途、审核依据与完整文件哈希；新增或变动的 PNG/SVG、字体、主题、插件及源码均默认拒绝，完成来源审核后才可批准。不得以文件入清单替代授权，也不得发布个人姓名或短姓名哈希黑名单。

编号字段默认严格逐位检查。资源可以用 `inputVariants` 显式声明其他输入字段或拆分分隔符；旧冻结格式的已存变体只在回放该快照时使用。回复容器可用 `replyItemPaths` 指定参与计数的子记录路径，或用 `replyItemTags` 声明子记录类型；未声明时保留旧的回帖项约定，不把主帖等其他记录算作回复。
