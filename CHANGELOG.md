# 变更记录

本文件记录 `mistake-notebook`（错题本）插件的迭代与变更记录。
新增功能时请在顶部追加一条。

## 未发布（Space 同步进行中）

- Muse「错题本」Space 2026-12-29 优化清单进入插件同步：搜题扩展到题干、选项、答案、解析、错因、知识点与卷子；AI 分类运行中可取消；导入粘贴切步不丢草稿；设置取消回退；确认操作执行中防误关，失败保留上下文并支持重试；列表筛选计数、排序与三态已复核。
- 原卷清理会先写删除恢复登记；原卷恢复到登记路径后，可在数据文件页人工确认按条恢复，冲突不覆盖。

## [2.13.0](https://github.com/Xtosunalive/mistake-notebook/compare/v2.12.0...v2.13.0) (2027-01-02)


### Features

* 重练卷当前题回车立即判分，交回只入账已填答案 ([#133](https://github.com/Xtosunalive/mistake-notebook/issues/133)) ([f3fc0d4](https://github.com/Xtosunalive/mistake-notebook/commit/f3fc0d478db89fff60482789d4af4a2744967da1b73cee14367f9cb84e8dc757))


### Bug Fixes

* 允许结束一份重练卷且不改写历史 ([#132](https://github.com/Xtosunalive/mistake-notebook/issues/132)) ([0cad0b9](https://github.com/Xtosunalive/mistake-notebook/commit/0cad0b960b754c3d1a61c957b65dac9046e3d919e93e3aac435a05a1d8b679ca))
* 学习分析列出仍在复习的错题，并按留下的错答保留复习卡 ([#131](https://github.com/Xtosunalive/mistake-notebook/issues/131)) ([743784d](https://github.com/Xtosunalive/mistake-notebook/commit/743784db89f6b1dee2b8413d8f8c12abd029de36df5e7e20ceddc3ec6b00bb08))
* 核对撤销批次与作答来源，保护草稿重导和跨库历史 ([#128](https://github.com/Xtosunalive/mistake-notebook/issues/128)) ([10fa6a8](https://github.com/Xtosunalive/mistake-notebook/commit/10fa6a8cc055829fc5a92206720c042596949ee404e051aa0a3dc4b4fbb9d33b))
* 统一备份导回的历史归属、预检确认和中断恢复 ([#130](https://github.com/Xtosunalive/mistake-notebook/issues/130)) ([c1d2ea7](https://github.com/Xtosunalive/mistake-notebook/commit/c1d2ea75d981e047cfeb15e9f0ed0f12d7cff4543672ec6b62fc06e926d66f49))
* 重练交回确认等待保存完成 ([#134](https://github.com/Xtosunalive/mistake-notebook/issues/134)) ([72115e4](https://github.com/Xtosunalive/mistake-notebook/commit/72115e4170dfa9d8e0a2f6a9a73cd4f7a7ee79de30f6cf15f3fdb5fa3250c8ce))

## [2.12.0](https://github.com/Xtosunalive/mistake-notebook/compare/v2.11.2...v2.12.0) (2027-01-02)


### Features

* 主观题带原答导入后记为待评，人工评定后计入作答记录 ([#124](https://github.com/Xtosunalive/mistake-notebook/issues/124)) ([05df509](https://github.com/Xtosunalive/mistake-notebook/commit/05df509cf1c5391d58cb9ce48619c656eafa43940b8466f4643b6bd44892cf34))


### Bug Fixes

* 修正撤销导入、备份导回与旧手写卷身份的合入后缺口 ([#127](https://github.com/Xtosunalive/mistake-notebook/issues/127)) ([e08cee7](https://github.com/Xtosunalive/mistake-notebook/commit/e08cee753813fdfc7095e394a472e6a6330e5ef554d3827a958d6ca84ca546bd))
* 统一保存、原卷身份、待评依据与备份导回的一致性 ([#126](https://github.com/Xtosunalive/mistake-notebook/issues/126)) ([5215b07](https://github.com/Xtosunalive/mistake-notebook/commit/5215b0703564d5fb4e60144ae0413d6177a289ff331aaa15c9443fd8c06071aa))

## [2.11.2](https://github.com/Xtosunalive/mistake-notebook/compare/v2.11.1...v2.11.2) (2027-01-02)


### Bug Fixes

* AI 讲解请求原样发送题干与代码，批注后重写不重复追加 ([#121](https://github.com/Xtosunalive/mistake-notebook/issues/121)) ([020d3dd](https://github.com/Xtosunalive/mistake-notebook/commit/020d3ddab73bc0c05ac3bf82f47cb79ebbc84d60d24023edfa8d085ae0a33d2e))
* 判重保留题干符号并比较选项，避免不同的题合并判错 ([#122](https://github.com/Xtosunalive/mistake-notebook/issues/122)) ([16fa399](https://github.com/Xtosunalive/mistake-notebook/commit/16fa399a8bd2b138e7cfb8b431bc1202859d26fe02d6c7b12dfeef90cbbe11d2))

## [2.11.1](https://github.com/Xtosunalive/mistake-notebook/compare/v2.11.0...v2.11.1) (2027-01-02)


### Bug Fixes

* AI 讲解请求按库内路径清洗并保留题干链接文字，修正重练卷题数与发送目标显示 ([#119](https://github.com/Xtosunalive/mistake-notebook/issues/119)) ([c21bbfb](https://github.com/Xtosunalive/mistake-notebook/commit/c21bbfb1f511a0d5f72ec6100cdfdd9ecc031299b76ce8fd72e60bb11ea3de38))

## [2.11.0](https://github.com/Xtosunalive/mistake-notebook/compare/v2.10.0...v2.11.0) (2027-01-01)


### Features

* 导入预览提示已删除卷子里的题目，引导先恢复 ([#116](https://github.com/Xtosunalive/mistake-notebook/issues/116)) ([9c31ae7](https://github.com/Xtosunalive/mistake-notebook/commit/9c31ae75f336599b6718c772754ae7a7119c38b52e4bf91283eb7b164c6cacac))
* 支持全科主观自评题、内联图片渲染与知识点 AI 讲解总结 ([#114](https://github.com/Xtosunalive/mistake-notebook/issues/114)) ([fc63fa1](https://github.com/Xtosunalive/mistake-notebook/commit/fc63fa10a9c138669063cbbc6eee7ef3f61c7703512721e9494cb85c366de317))
* 支持简体中文、英文与韩语三语国际化 ([#108](https://github.com/Xtosunalive/mistake-notebook/issues/108)) ([8a3fecc](https://github.com/Xtosunalive/mistake-notebook/commit/8a3feccf165c605398a1c37937030dfce32bc6a3e440d31906da2a1782de9c99))
* 统一全站标准页码分页组件并移除每页条数提示 ([#113](https://github.com/Xtosunalive/mistake-notebook/issues/113)) ([3d9352b](https://github.com/Xtosunalive/mistake-notebook/commit/3d9352b5eb0a37703925990f326fb91a64daf769c274b2570a3c7671a6522b50))
* 补齐本地模型快捷引导、删卷同步清作答选项并将开始复习移至顶栏 ([#110](https://github.com/Xtosunalive/mistake-notebook/issues/110)) ([b2cca59](https://github.com/Xtosunalive/mistake-notebook/commit/b2cca59cc0de64b4504a7e7eba96b29dab69516f39312d80a01e0e68ce3c97b2))


### Bug Fixes

* AI 讲解请求清除残留的本地路径与资源地址 ([#118](https://github.com/Xtosunalive/mistake-notebook/issues/118)) ([3a37305](https://github.com/Xtosunalive/mistake-notebook/commit/3a3730500d23411b4834223b0d99f0119ea734f714ea4be1bb156603b99517c7))
* 保护删卷流水与知识点写回，统一主观题判分和重练定位 ([#115](https://github.com/Xtosunalive/mistake-notebook/issues/115)) ([5b1872a](https://github.com/Xtosunalive/mistake-notebook/commit/5b1872a69e0ee070bd968912b0adf5ca058867e2a1d6f24e62ecb9bc1c66a280))
* 修复删除恢复卡片时间戳校验并统一题库与复盘库题号搜索口径 ([#87](https://github.com/Xtosunalive/mistake-notebook/issues/87) [#84](https://github.com/Xtosunalive/mistake-notebook/issues/84)) ([#112](https://github.com/Xtosunalive/mistake-notebook/issues/112)) ([01bf7ad](https://github.com/Xtosunalive/mistake-notebook/commit/01bf7ad8616e2b9f3a03d8df58d511fc05ae10a7b7eced6a56b2e544ef9cc3f2))
* 题库页去掉重复页名标题 ([#111](https://github.com/Xtosunalive/mistake-notebook/issues/111)) ([987b526](https://github.com/Xtosunalive/mistake-notebook/commit/987b526324a5984b680cb57ff82155f58e4a6cce1179400ac72df7338fbd8361))
* 题目详情的关联卷子可以打开原卷 Markdown ([#117](https://github.com/Xtosunalive/mistake-notebook/issues/117)) ([3271d83](https://github.com/Xtosunalive/mistake-notebook/commit/3271d835c6fdfbea8708d34cbc1f2d824dd6765ac4b09bd1967332c7c2e39805))

## [2.10.0](https://github.com/Xtosunalive/mistake-notebook/compare/v2.9.2...v2.10.0) (2027-01-01)


### Features

* 重练卷与原卷双向定位和返回作答 ([#99](https://github.com/Xtosunalive/mistake-notebook/issues/99)) ([#104](https://github.com/Xtosunalive/mistake-notebook/issues/104)) ([cc50c00](https://github.com/Xtosunalive/mistake-notebook/commit/cc50c00541cfeab3583beea9090057d77a2138b6976cb1a634e6ff17bac4f964))
* 题库统一选卷、重练卷作答与自动判分 ([#99](https://github.com/Xtosunalive/mistake-notebook/issues/99)) ([#103](https://github.com/Xtosunalive/mistake-notebook/issues/103)) ([16f1368](https://github.com/Xtosunalive/mistake-notebook/commit/16f1368cc40199d0ae2fe1a789740664b74a632782ad8c542b2468454845f974))


### Bug Fixes

* 放行登记路径的普通 Markdown 原卷指纹核验并清理备份预检残留文案 ([#99](https://github.com/Xtosunalive/mistake-notebook/issues/99)) ([#105](https://github.com/Xtosunalive/mistake-notebook/issues/105)) ([02ada46](https://github.com/Xtosunalive/mistake-notebook/commit/02ada46957e5e4eb3dcf6fc457fcfa45478e3e48a905d144d7b96dd4ba5dd4ae))
* 防止同名重练卷误认文件与成绩 ([#99](https://github.com/Xtosunalive/mistake-notebook/issues/99)) ([#100](https://github.com/Xtosunalive/mistake-notebook/issues/100)) ([6ee9d16](https://github.com/Xtosunalive/mistake-notebook/commit/6ee9d16983da8243d0edf47402a211415b5928fe89058b3f4d31b78201656583))

## [2.9.2](https://github.com/Xtosunalive/mistake-notebook/compare/v2.9.1...v2.9.2) (2026-12-29)


### Bug Fixes

* 保留迁移原始错误与提示入口 [#60](https://github.com/Xtosunalive/mistake-notebook/issues/60) ([#95](https://github.com/Xtosunalive/mistake-notebook/issues/95)) ([70e66d9](https://github.com/Xtosunalive/mistake-notebook/commit/70e66d93402e35d4c76df1b255f8424e9cb5e216785c2a8c77d3507e7a619e49))
* 修复导入撤销验收反馈 [#90](https://github.com/Xtosunalive/mistake-notebook/issues/90) ([#96](https://github.com/Xtosunalive/mistake-notebook/issues/96)) ([2c952eb](https://github.com/Xtosunalive/mistake-notebook/commit/2c952eb0ef065027cc861e459337afa92c31b24208600afabbd89c948b33026a))

## [2.9.1](https://github.com/Xtosunalive/mistake-notebook/compare/v2.9.0...v2.9.1) (2026-12-29)


### Bug Fixes

* 稳定导入撤销快照时间 [#90](https://github.com/Xtosunalive/mistake-notebook/issues/90) ([#93](https://github.com/Xtosunalive/mistake-notebook/issues/93)) ([75314be](https://github.com/Xtosunalive/mistake-notebook/commit/75314beb6dd6f8d6add1020c82a27b208fcfcba74de7b97f1455c7bf8ebd2027))

## [2.9.0](https://github.com/Xtosunalive/mistake-notebook/compare/v2.8.0...v2.9.0) (2026-12-29)


### Features

* 补齐导入撤销与安全重试 [#90](https://github.com/Xtosunalive/mistake-notebook/issues/90) ([#91](https://github.com/Xtosunalive/mistake-notebook/issues/91)) ([2400a92](https://github.com/Xtosunalive/mistake-notebook/commit/2400a92159eccfc79f9037922b4098d19c5655a99b11fdf14be9d05a20eefbb2))

## [2.8.0](https://github.com/Xtosunalive/mistake-notebook/compare/v2.7.1...v2.8.0) (2026-12-29)


### Features

* 补齐删除恢复登记与后悔药 ([#88](https://github.com/Xtosunalive/mistake-notebook/issues/88)) ([ceceea5](https://github.com/Xtosunalive/mistake-notebook/commit/ceceea5c85f0cd4d034435185f74375832198a93793b4e08a40c15ffeafa751f))

## [2.7.1](https://github.com/Xtosunalive/mistake-notebook/compare/v2.7.0...v2.7.1) (2026-12-29)


### Bug Fixes

* 统一题库与复盘库搜索口径 ([#85](https://github.com/Xtosunalive/mistake-notebook/issues/85)) ([a347d98](https://github.com/Xtosunalive/mistake-notebook/commit/a347d98033055ebf0896ae9eb85743d449877bb1ae86e98648d00e87899e38af))

## [2.7.0](https://github.com/Xtosunalive/mistake-notebook/compare/v2.6.0...v2.7.0) (2026-12-29)


### Features

* 补齐完整备份导出与导回 ([#82](https://github.com/Xtosunalive/mistake-notebook/issues/82)) ([68eea21](https://github.com/Xtosunalive/mistake-notebook/commit/68eea219c995e1f869957b493f123882e2cb0ef85616cf60b20888b9b838737f))

## [2.6.0](https://github.com/Xtosunalive/mistake-notebook/compare/v2.5.0...v2.6.0) (2026-12-29)


### Features

* 补齐复习卡归档与恢复 ([#79](https://github.com/Xtosunalive/mistake-notebook/issues/79)) ([64006ae](https://github.com/Xtosunalive/mistake-notebook/commit/64006ae13032e88a0c12da4a18dec37757de9dabb2059da2a70082cdc5f29bfb)), closes [#78](https://github.com/Xtosunalive/mistake-notebook/issues/78)

## [2.5.0](https://github.com/Xtosunalive/mistake-notebook/compare/v2.4.0...v2.5.0) (2026-12-29)


### Features

* 补齐数据对账与保存回执 ([#76](https://github.com/Xtosunalive/mistake-notebook/issues/76)) ([05fd83e](https://github.com/Xtosunalive/mistake-notebook/commit/05fd83e7cf96cc2d9947973ad4fa2aa91c2b9c8970460466c3694611ad9a85c0))

## [2.4.0](https://github.com/Xtosunalive/mistake-notebook/compare/v2.3.0...v2.4.0) (2026-12-29)


### Features

* 支持跨卷重练包与纸面回填 ([#74](https://github.com/Xtosunalive/mistake-notebook/issues/74)) ([8d8efc6](https://github.com/Xtosunalive/mistake-notebook/commit/8d8efc69b8eb5c84026ab20e9ffaeb6157f646bf6ae85c54b4f1617a586d7f74))
* 生成题库重练包 ([#71](https://github.com/Xtosunalive/mistake-notebook/issues/71)) ([1479a17](https://github.com/Xtosunalive/mistake-notebook/commit/1479a17ca6c62c4da0ceceb0f1e9fb3919ff042abfacfa43d57ee4e25b956498))

## [2.3.0](https://github.com/Xtosunalive/mistake-notebook/compare/v2.2.0...v2.3.0) (2026-12-29)


### Features

* 同步 Space 基础交互优化 ([#70](https://github.com/Xtosunalive/mistake-notebook/issues/70)) ([fc3d60d](https://github.com/Xtosunalive/mistake-notebook/commit/fc3d60d36ba191e9df087e39570311baa698235601b34a2ba5233f0e8701c6cf))
* 知识点管理按试卷分组并按需多选 ([#66](https://github.com/Xtosunalive/mistake-notebook/issues/66)) ([#67](https://github.com/Xtosunalive/mistake-notebook/issues/67)) ([ced7133](https://github.com/Xtosunalive/mistake-notebook/commit/ced7133e3d9416f47a8f5071066012fb7a3ddd3a80898447cf692bd2870138fb))
* 题库一列与学习卡降密度呈现 ([#61](https://github.com/Xtosunalive/mistake-notebook/issues/61)) ([#62](https://github.com/Xtosunalive/mistake-notebook/issues/62)) ([ac536ea](https://github.com/Xtosunalive/mistake-notebook/commit/ac536ea6c074a2d9633a169a570aae89ecd4ba91839d4bed69e5dde7bcd46e89))


### Bug Fixes

* 清理旧插件标识和旧目录残留 ([#68](https://github.com/Xtosunalive/mistake-notebook/issues/68)) ([#69](https://github.com/Xtosunalive/mistake-notebook/issues/69)) ([61d58a8](https://github.com/Xtosunalive/mistake-notebook/commit/61d58a822a628627e8b9b84037ebebac430d3938f3ea0803da10039297817da5))
* 错题作答切作答卡并同步筛选与学习入口 ([#64](https://github.com/Xtosunalive/mistake-notebook/issues/64)) ([819addb](https://github.com/Xtosunalive/mistake-notebook/commit/819addb065f7f8f5702bbe5e2de031e27f4e78fa2b6fb32df6aa6e86f06a5a49))
* 题库解析入口缩短文案 [#61](https://github.com/Xtosunalive/mistake-notebook/issues/61) ([#65](https://github.com/Xtosunalive/mistake-notebook/issues/65)) ([14345a9](https://github.com/Xtosunalive/mistake-notebook/commit/14345a9adbdd96e4a0709b99c31b64565a65360b85f3cc9f7c929b267e04a678))

## [2.2.0](https://github.com/Xtosunalive/mistake-notebook/compare/v2.1.0...v2.2.0) (2026-12-28)


### Features

* **analysis:** 作答统计改用 Chart.js 折线图 ([#21](https://github.com/Xtosunalive/mistake-notebook/issues/21)) ([7980f44](https://github.com/Xtosunalive/mistake-notebook/commit/7980f44dd911d840aa769a6b681a428617b5b99132fc75e0d651c0216e230143))
* Mose-Isolate 主题与骨架样式 ([#39](https://github.com/Xtosunalive/mistake-notebook/issues/39)) ([#40](https://github.com/Xtosunalive/mistake-notebook/issues/40)) ([d4a022e](https://github.com/Xtosunalive/mistake-notebook/commit/d4a022ea9c31ee42ef87620533a4922b2554f456fb1313d2665ba03f72159a36))
* UI/UX 迭代第三步——分析页口径联动与自适应分页 ([#43](https://github.com/Xtosunalive/mistake-notebook/issues/43)) ([#44](https://github.com/Xtosunalive/mistake-notebook/issues/44)) ([3571434](https://github.com/Xtosunalive/mistake-notebook/commit/35714348b3ec4b83c1b84241464c2c7e5f2e722ca04cbb1d8e3f39513f1859cb))
* UI/UX 迭代第二步——页签、筛选与入口 ([#41](https://github.com/Xtosunalive/mistake-notebook/issues/41)) ([#42](https://github.com/Xtosunalive/mistake-notebook/issues/42)) ([46452cb](https://github.com/Xtosunalive/mistake-notebook/commit/46452cb92444cc29e86c6ca05e76c4ecfefcb824cac5286d849d4bc998b29c28))
* 升级薄弱知识点排行和优先处理题单 ([#27](https://github.com/Xtosunalive/mistake-notebook/issues/27)) ([#28](https://github.com/Xtosunalive/mistake-notebook/issues/28)) ([6f19f2d](https://github.com/Xtosunalive/mistake-notebook/commit/6f19f2d013b64785c97d1e9ee444e8051292e959d08c577b86fb3537bdb6ad6d))
* 学习分析折线图对齐原型 ([#50](https://github.com/Xtosunalive/mistake-notebook/issues/50)) ([#51](https://github.com/Xtosunalive/mistake-notebook/issues/51)) ([7c2ca0a](https://github.com/Xtosunalive/mistake-notebook/commit/7c2ca0a550f2f24e30c68e91187e7235d5a95a626b087169de181452d7d8cc7f))
* 汇总改为原型小票并移除复习会话封面 ([#46](https://github.com/Xtosunalive/mistake-notebook/issues/46)) ([#47](https://github.com/Xtosunalive/mistake-notebook/issues/47)) ([afea99a](https://github.com/Xtosunalive/mistake-notebook/commit/afea99a9b8adae036e8a220bb67fd1316257550d5f7abcfd999246f0fb6db199))
* 知识点学习首版与稳定笔记关联 ([#56](https://github.com/Xtosunalive/mistake-notebook/issues/56)) ([34ff0e2](https://github.com/Xtosunalive/mistake-notebook/commit/34ff0e26d81cc0a0732b18e636ed40affa352fda294c76ced85bb5eacc9b946c))
* 知识点管理增加知识点笔记入口 ([#54](https://github.com/Xtosunalive/mistake-notebook/issues/54)) ([#55](https://github.com/Xtosunalive/mistake-notebook/issues/55)) ([f26113a](https://github.com/Xtosunalive/mistake-notebook/commit/f26113a6e819fcbe33cf7ada730b7630dbf31f76a2cf341ed8c975e0c20ab340))
* 题库、知识点自动整理与人工复核、逐次错因和自主练习 ([#29](https://github.com/Xtosunalive/mistake-notebook/issues/29), [#31](https://github.com/Xtosunalive/mistake-notebook/issues/31), [#32](https://github.com/Xtosunalive/mistake-notebook/issues/32)) ([#30](https://github.com/Xtosunalive/mistake-notebook/issues/30)) ([d1f22f8](https://github.com/Xtosunalive/mistake-notebook/commit/d1f22f80221c67c534ef5b972bb74f35a5d8bae9065e54bc5e7764dca14f6b89))


### Bug Fixes

* harden note migrations and screenshot guards ([#59](https://github.com/Xtosunalive/mistake-notebook/issues/59)) ([6023bf3](https://github.com/Xtosunalive/mistake-notebook/commit/6023bf386577986ef09d62a777c45e300bc49e79f30f37838a93dd3ee1480ee7)), closes [#57](https://github.com/Xtosunalive/mistake-notebook/issues/57)
* protect knowledge notes and review flows ([#58](https://github.com/Xtosunalive/mistake-notebook/issues/58)) ([1b1a0b3](https://github.com/Xtosunalive/mistake-notebook/commit/1b1a0b305d7edcc5b62c7f60784922176e8e38521b5147f8b1c2e272d2032a5c))
* 今日复习页去掉重复页名标题 ([#52](https://github.com/Xtosunalive/mistake-notebook/issues/52)) ([#53](https://github.com/Xtosunalive/mistake-notebook/issues/53)) ([42074ee](https://github.com/Xtosunalive/mistake-notebook/commit/42074ee9cfb6c2343a4c6c60f990b258130766410efc2d87f85a422ba58cacdc))
* 保护原卷与作答记录，统一判分并优化搜索和学习分析 ([#26](https://github.com/Xtosunalive/mistake-notebook/issues/26)) ([342b61c](https://github.com/Xtosunalive/mistake-notebook/commit/342b61c8c592c59d7d61535779081de7b367a899d7358725928609efff233aed))
* 学习分析折线图按日期整列点选 ([#48](https://github.com/Xtosunalive/mistake-notebook/issues/48)) ([#49](https://github.com/Xtosunalive/mistake-notebook/issues/49)) ([fd0ff31](https://github.com/Xtosunalive/mistake-notebook/commit/fd0ff31b6e5a0bd57a319fab5ce91f95c091689f7792c46c0e48cdc790a78c8c))
* 对齐薄弱知识点的题数与错误率，展示优先复习的最近作答 ([#33](https://github.com/Xtosunalive/mistake-notebook/issues/33)) ([#36](https://github.com/Xtosunalive/mistake-notebook/issues/36)) ([8a395c6](https://github.com/Xtosunalive/mistake-notebook/commit/8a395c672d196e066b0fdf9b23efd829a11b1410224ca2e113f83fd270b961c3))
* 将模型设置入口移到插件设置页末尾 ([#38](https://github.com/Xtosunalive/mistake-notebook/issues/38)) ([eac52e2](https://github.com/Xtosunalive/mistake-notebook/commit/eac52e27c32a718728edda6bb17cd4d6a3d068c6411eca32cbabbd33edbe781e))
* 精简界面文案、调整 AI 整理弹窗和学习分析首屏 ([#33](https://github.com/Xtosunalive/mistake-notebook/issues/33)) ([#34](https://github.com/Xtosunalive/mistake-notebook/issues/34)) ([80521ce](https://github.com/Xtosunalive/mistake-notebook/commit/80521ce1d30f6f6d4f45cc51003706cd35452ad3a7513548b7e3f2504e427832))
* 精简题库和学习分析操作，支持 AI 失败后直接重试 ([#33](https://github.com/Xtosunalive/mistake-notebook/issues/33)) ([#35](https://github.com/Xtosunalive/mistake-notebook/issues/35)) ([4ddbe38](https://github.com/Xtosunalive/mistake-notebook/commit/4ddbe385a13cb91237a557e4ac0ebd1978339aded97f8fb9e8e963a3dfad02fd))
* 重算每日统计并支持清理无对应题目的历史作答 ([#37](https://github.com/Xtosunalive/mistake-notebook/issues/37)) ([a96a0dc](https://github.com/Xtosunalive/mistake-notebook/commit/a96a0dc5961e1923baa8fe9747c1464c7737327b964652d4408a4ee894b59ce3))

## [2.1.0](https://github.com/Xtosunalive/mistake-notebook/compare/v2.0.0...v2.1.0) (2026-12-25)


### Features

* 增加复习跳过、暂停续播、完成汇总与手动已掌握 ([#17](https://github.com/Xtosunalive/mistake-notebook/issues/17)) ([f28aa13](https://github.com/Xtosunalive/mistake-notebook/commit/f28aa138df3654645697f1b73c65057f8b9d881b941d47a84b779e0eda302f03))
* 统一首页复习队列与直达练习入口 ([#14](https://github.com/Xtosunalive/mistake-notebook/issues/14)) ([7ba3478](https://github.com/Xtosunalive/mistake-notebook/commit/7ba347873fdde95303ddff8847213a1cf9f3a42b7fd83cffa0654af5c82a5c4a))

## [2.0.0](https://github.com/Xtosunalive/mistake-notebook/compare/v1.0.0...v2.0.0) (2026-12-25)


### ⚠ BREAKING CHANGES

* 统一使用独立插件标识 mistake-notebook 并删除旧文件 ([#5](https://github.com/Xtosunalive/mistake-notebook/issues/5))

### Features

* adapt paths, atomic writes, parsing and desktop styles for Windows ([#1](https://github.com/Xtosunalive/mistake-notebook/issues/1)) ([055cef8](https://github.com/Xtosunalive/mistake-notebook/commit/055cef86c84bdcdc95eaef71244bf2277e8b5012e1899e23ed199cfbb156bddf))
* 统一使用独立插件标识 mistake-notebook 并删除旧文件 ([#5](https://github.com/Xtosunalive/mistake-notebook/issues/5)) ([2556feb](https://github.com/Xtosunalive/mistake-notebook/commit/2556febbede5fafb401221cfe548e0e41f3b374bb859cc74e6f2192e376dfc2b))
* 复习作答回路键盘化并保留提交后选项标对错 ([#9](https://github.com/Xtosunalive/mistake-notebook/issues/9)) ([2881097](https://github.com/Xtosunalive/mistake-notebook/commit/288109737220000f1255b6ff40c50874e3b26fbfb82e6ec49268ad9a0c0fb356))
* 适配 Windows 端路径、写盘、文本解析与桌面样式 ([#1](https://github.com/Xtosunalive/mistake-notebook/issues/1)) ([0e29861](https://github.com/Xtosunalive/mistake-notebook/commit/0e29861fe628b6edcbb302debb8f70ebda17c13528463f655d6845ebe60904f2))


### Bug Fixes

* restore import flow after legacy data migration ([#7](https://github.com/Xtosunalive/mistake-notebook/issues/7)) ([0f93614](https://github.com/Xtosunalive/mistake-notebook/commit/0f936148134ab2719f972cb103c3850fd69e9d7eb48e2476d0df164b9b14ce6c))
* 修复 SHA-256 仓库在 Actions 中的 checkout 失败 ([#12](https://github.com/Xtosunalive/mistake-notebook/issues/12)) ([b082430](https://github.com/Xtosunalive/mistake-notebook/commit/b082430e70e45480159782d70da183df95fa77102846348d2d7a64ce5672d67a))

## 2026-12-25

### 界面收敛：图标按钮、精简文案、自定义下拉

- 抽取共享组件：`collapsibleCard` 增加 nested 变体；新增 `taskRow` 渲染器统一生成 统一待办任务行，待复习列表与优先处理只传数据/动作，不再分别写行 DOM 与页面级行样式。
- 待复习列表与优先处理行改为 统一待办任务行：16px 圆形勾选位、12.5px 正文、无边框紧凑行（5px 8px）、药丸到期/状态标签、24px 缩进来源行；分段胶囊改用 999px 药丸圆角。
- 模块卡片完整对齐 统一模块卡片：16px 图标位 + 13px/600 标题标头、右侧 2px 间距操作区与 26px 折叠按钮、12px/14px 正文内边距、WAAPI 高度/内边距/透明度折叠动画（240–320ms 缓动、reduced-motion 降级）；优先处理去掉副标题，改为「顽固错题 / 巩固到期」带计数轻量页签切换。
- 全站模块卡片统一为 统一卡片风格：统一标头（标题/副标题/右侧操作/收起箭头）+ 正文结构，点击标头即可收起/展开，折叠状态写入 localStorage；覆盖待复习列表、导入卷子、已导入卷子、作答统计、薄弱知识点、优先处理、已消除分组、数据文件及题目详情弹窗。
- 学习分析趋势图：补齐 Y 轴 0 / 中值 / 上限刻度、均值参考线标签与浅网格；图例移到卡片标题行右侧；无数据时保留浅网格并叠加引导浮层（开始今日复习，题库为空时去导入第一份卷子）。
- 学习分析：把作答统计顶部散落的指标改为 4 列 KPI 卡片（作答总数、正确率、学习活跃、待优先处理），补充日均、答对答错色点、连续打卡及优先处理拆分，待优先处理卡可点击锚点跳至下方优先处理卡片。
- 学习分析：时间范围改为「作答统计」标题右侧的分段胶囊控件，只作用于周期指标、趋势图和薄弱知识点；「优先处理」独立为实时待办卡片。
- 原卷 Markdown 作为唯一来源：启动/刷新及原卷删除、移走时自动核对 `papers.json`，清理缺失原卷对应的卷子、关联以及不再被其他卷引用的题目和卡片（共享题目保留）。
- 复习封面删除底部预设切换小圆点，保留右上角切换按钮与上传自定义照片入口。
- 修复无 Markdown 来源导入（填入示例、纯文本 / JSON 粘贴）失败：空来源不再先经 `normalizePath` 变成根路径 `/`，导入后自动按模板创建原卷与随卷错题本 Markdown。
- 数据文件页：无卷子时不再渲染空白卷子下拉框，并为异步渲染结果补做图标水合（下拉箭头等不再丢失）。
- 导入页顶栏位置反馈：处于导入流程时「导入卷子」由主色主按钮降为次级激活态（`is-active` + `mn-subtle` + `aria-current=page`），页签不再高亮。
- 导入第 1 步工具下沉到文本框头部工具栏：左侧纯文本 / JSON 格式切换联动格式提示与占位符，右侧合并为「填入示例」与带文字的「清空内容」。
- 导入卡片将三步步骤条移到最顶部统领流程；第 2、3 步隐藏卷子标题、示例、清空及 Markdown 读取入口，只保留当前步骤内容。
- 导入页移除「文件路径与模板」折叠区块，以及配套的目标路径实时刷新与样式。
- 「原卷 / 错题本笔记 / 查看原卷 / 作答记录」文字按钮改为纯图标按钮（`file-text` / `notebook-pen` / `history`），以 `title` 与 `aria-label` 保留名称。
- 删除题目卡、复习会话、题目详情与生成 Markdown 中的「还需答对 N 次」文案。
- 今日复习移除顶部大卡片，唯一主按钮「开始复习」移到列表工具栏右侧；首页列表行文案精简为「卷子名，到期 日期」。
- 学习分析「优先处理」卡片移除重复的「错题队列」入口；全站不再保留原生 `<select>`，卷子选择与标签筛选统一为适配设计的自定义下拉列表。
- 涉及文件：`src/mistake-notebook/view.ts`、`src/mistake-notebook/ui/modals.ts`、`src/mistake-notebook/adapters/markdown.ts`、`styles/components.css`、`styles/notebook.css`、`styles/responsive.css`、`tests/ui-hygiene.mjs`、`tests/obsidian-ui-smoke.mjs`。

### 删除主导航背景换肤，仅保留复习封面图

- 删除主导航右侧的换肤入口、浮层与底层背景图层，顶栏恢复为宿主底色；`ui/cover.ts` 中的 `NavSkinState`、`navSkinOptions`、`navSkinUrl`、`load/saveNavSkinState` 及相关令牌与样式一并移除，不再保留兼容层。
- 做题复习卡顶部的 Cover 背景图、预设切换与自定义照片上传保持原样。
- 涉及文件：`src/mistake-notebook/view.ts`、`src/mistake-notebook/ui/cover.ts`、`src/mistake-notebook/styles/shell.css`、`src/mistake-notebook/styles/tokens.css`、`tests/obsidian-ui-smoke.mjs`。

### 主导航改为方案B：两页签 + 右侧动作区

- 顶部主导航只保留「今日复习 / 卷子」两个页签；原「导入卷子」改为主导航右侧的 32px 主色按钮，原「学习分析」改为右侧 32px 线性图标入口（激活时主色），数据文件图标保持原位。
- 原「错题队列」并入今日复习：页头概览卡下直接展示 4 张状态筛选卡、待复习列表工具栏（标签筛选）与列表行；今日复习每屏只保留「开始复习」一个实心主按钮。学习分析、错题详情与卷子页返回入口统一回到今日复习；卷子页返回按钮的无障碍标题改为「返回今日复习」。
- 清理旧的独立错题队列页面与今日旧队列块样式，相关冒烟与 UI 卫生断言更新为两页签布局；`home-light.png` 基线改为今日复习合并页。
- 涉及文件：`src/mistake-notebook/view.ts`、`src/mistake-notebook/types.ts`、`src/mistake-notebook/styles/shell.css`、`src/mistake-notebook/styles/components.css`、`tests/ui-hygiene.mjs`、`tests/obsidian-ui-smoke.mjs`。

### 卷子页页头合并：返回错题库收进圆角图标按钮

- 去掉独立的「← 返回错题库」文字行，改为卷子标题左侧的 32px 圆角返回图标按钮（`#mn-go-bank`，保留 aria-label 与 title）；标题选择器、题量与右侧原卷/错题本笔记合并进单行页头，减少与 Obsidian 原生栏、插件导航栏叠加的割裂感。

### 主导航换肤改为柔和罩层

- 主导航换肤从「深色蒙层 + 白字」改为「宿主底色 72% 柔和罩层 + 宿主文字色」，背景图只透出低饱和晕染，边界不再出现整条黑块；Tab 激活指示线与图标 hover 恢复使用宿主动态色。
- 涉及文件：`styles/tokens.css`、`styles/shell.css`。

## 2026-12-25

### 今日复习全量化，学习分析只留重点题

- 今日复习：列表与「开始复习」队列改为「所有错过且尚未掌握」的题（`status !== mastered`，含错题本待做与巩固中），按到期日升序、连错次数降序；首页文案改为「待复习错题」，巩固中的行标注「巩固中，到期 日期」。
- 学习分析：移除与首页重复的「当前待复习」列和「开始复习」按钮，卡片改名「优先处理」，只保留两组重点：顽固错题（`is_leech` 且未掌握，按连错次数降序，标注「错 N 次，错题本内 / 巩固中」）与巩固到期（以前答对过、巩固期到期回炉的题，按到期日升序）；顽固题点击跳到错题队列并套用顽固筛选，右上角给出错题队列入口。
- 已掌握的题统一从顽固错题统计与筛选中排除（错题队列状态卡、顽固筛选、reviewMetrics）。
- 卷子页跳转支持定位已消除 / 巩固中的题：自动展开折叠区并滚动高亮。
- 涉及文件：`src/mistake-notebook/view.ts`、`src/mistake-notebook/domain/review.ts`、`tests/ui-hygiene.mjs`、`README.md`。

## 2026-12-25

### 主导航换肤入口与封面底部进度条修正

- 主导航右侧新增换肤按钮（palette 图标）：浮层点选「默认 / 晨雾山丘 / 海岸暮色 / 深林晨雾 / 静夜书灯 / 自定义照片」，与复习封面共用同一组背景图；支持本地上传照片并压缩写入 localStorage（`mistake-notebook:nav-skin`），换肤后用宿主底色做 72% 柔和罩层，顶栏呈低饱和浅色晕染并保留宿主文字色与强调色指示线（不再压深色蒙层改白字，避免整条全黑与页面割裂），点击浮层外或按 Esc 关闭。
- 复习封面底部进度条改为内缩 20px、离底 10px，轨道改深色半透明、填充用柔白，底部圆角完整保留封面底色，不再出现贴底白条。
- 测试同步：冒烟新增主导航换肤浮层/持久化与封面进度条内缩断言；更新 `ui/cover.ts`、`view.ts`、`styles/{tokens,shell,notebook}.css`、`tests/obsidian-ui-smoke.mjs`。

### 复习会话封面头图与答题反馈重排

- 错题队列指标卡：去掉图标（含 emoji 与线性图标），清理 `.mn-stat-icon` 样式，只保留黑色文字（24px 数值 + 12px 标签）。
- 今日复习会话：顶部新增封面头图（4 张内置 SVG 预制背景 + 上传自定义照片并压缩存储），右上角提供切换与上传按钮、右下角圆点可直接切换，选择写入 localStorage；「今日复习 / 第 x / y 题」、底部进度细条和「结束复习」融合进封面；主体容器放宽到 672px（max-w-2xl）。
- 答题卡与反馈：去掉重复的大号题号与「● 答错」细长条；答错反馈改为柔和玫瑰红底（答对为浅翠绿底），「你的作答 / 正确答案」左右并排对比块，解析独立留白，右下角只保留主色「下一题」按钮。
- 涉及文件：`src/mistake-notebook/ui/cover.ts`（新建）、`view.ts`、`styles/tokens.css`、`styles/notebook.css`、`styles/components.css`、`styles/responsive.css`。

### 吸收原型的信息结构，按《全局 UI 统一规范》落地

- 全局壳：顶栏改为单行 48px、底部指示线 Tab（去灰底胶囊框），数据文件图标并入同一行；正文统一 896px 居中容器，顶栏内层与正文共用一条左轴线。
- 卡片与控件：页面与顶栏背景和 Obsidian 主底色一致（不叠灰色画布），卡片用 1px 细边线加 极轻双层阴影（`0 1px 2px rgba(0,0,0,.025), 0 4px 14px rgba(0,0,0,.03)`）区分层次，状态卡 hover 轻抬升；主按钮保持每屏 1 个（导入页「从原卷模板新建」降为次按钮）；次按钮改浅灰底，轻量操作改 ghost；下拉统一封装为右侧 chevron 图标的 `.mn-select-wrap`。
- 卷子页：删除工具栏卡片，改为无卡页头（返回错题库、标题即卷子切换器、题量 meta、原卷/错题本笔记轻按钮）；题目卡改单列流式排版（题号+题型+还需答对 → 大字号题干 → 灰胶囊标签与上次作答 → 整行选项条 → 标答切换面板 → 左 ghost 右次按钮+主按钮），移除字段行 label 与 `<details>` 小三角；已消除分组改为自绘 chevron 折叠卡。
- 错题队列：4 张状态卡统一指标卡排版（24px 粗体数值 + 12px 标签、卡内文字统一正文黑色（图标后续已移除）），等宽四等分，选中态只保留主题色细框、不铺底色；工具栏移到列表卡外，删除与状态卡重复的状态下拉；行内状态与逾期各自成胶囊（待作答回归中性点，逾期单独玫瑰红点），「去错题本」降为次按钮。
- 测试同步：`ui-hygiene` 改为校验单列题目卡与卡外工具栏；冒烟测试改点状态卡与自定义折叠按钮，对比度检查对象改为灰胶囊标签。

## 2026-12-25

### 主题回到 Obsidian 宿主基础，只打磨布局节奏

- `tokens.css` 语义令牌全部改为映射 Obsidian 宿主变量（背景、文字、强调色、边框、字体、暗色模式），删掉固定 zinc/indigo 配色与暗色覆盖，不加背景装饰。
- 布局打磨：内容宽度收为 1120px；错题队列标题行「筛出 N 题」收进标题副行、右侧只留「开始复习」按钮；状态卡选中态改为主色浅底 + 主色描边/文字；导入页空状态隐藏空状态条。
- 保留 lucide 图标与组件变体（Tabs/Card/Badge/Button/Select）。

## 2026-12-25

### 主题定稿：shadcn/ui 语义令牌 + Tailwind 色阶 + lucide 图标

- `tokens.css` 重写为 shadcn 语义层（`--sh-*`）：中性色 zinc、主色 indigo（light `#4f46e5` / dark `#6366f1`），状态色只用 red-600 / green-600 / amber-600（dark 500），并有 `body.theme-dark` 暗色映射；所有 `--mn-*` 只做别名，业务样式不再读宿主 accent 或写死亮紫/纯色。
- 组件按 shadcn 变体落位：Tabs 选中态改 foreground + 600、Badge（`.mn-status`）改小圆角描边标签（状态色只在圆点）、Button 的 default/outline/ghost 悬停统一走语义令牌。
- 图标改用 Obsidian `setIcon`（lucide）：右上「数据文件」改 `database` 图标按钮（aria-label 保留）、「开始复习」加 `play`、标签筛选加 `filter` 前置图标；渲染后由 `hydrateIcons()` 统一注入。
- 涉及文件：`src/mistake-notebook/styles/tokens.css`、`components.css`、`shell.css`、`src/mistake-notebook/view.ts`。

## 2026-12-25

### 页面文案收敛：只留决策依据，结构能表达的不再用文字

- 今日复习：删首屏说明段、路径契约块、队列副标题与空态机制说明。
- 导入卷子：格式 pill、缺答案提示、警告只留一处；删预览汇总、仓库快照、步骤说明段与流程解释；确认卡精简为总题数 / 新增 / 首做错题；路径与模板折叠进 details。
- 卷子：题目状态只留「还需答对 N 次」；删「已毕业」、展开/收起文字与机制说明，展开态改用箭头；空态去掉解释句。
- 错题队列：4 张状态卡改为互斥的可点筛选卡（`mn-stat-btn`，点一张只亮一张，顽固错题不再是叠加开关），紧凑小卡一行排开、选中用主色填充；状态下拉去掉重复计数并同步补「顽固错题」项；删阶段名与「全库 M 题」。
- 学习分析：删工具栏计数、半程标注、峰值解释、知识点「错误 M 次」、行动行里的累计错次；「按错题数」收进 tooltip；无历史差值显示 `—`。
- 涉及文件：`src/mistake-notebook/view.ts`、`ui/components.ts`、`styles/components.css`、`styles/notebook.css`、`tests/ui-hygiene.mjs`。

## 2026-12-25

### 数据实时刷新与移除“统计至”文案

- 监听数据目录（`.mistake-notebook/english-srs/`）的 `modify` / `create` / `delete` / `rename` 事件，debounce 后静默从磁盘重读；插件自身写盘期间更新基线指纹，避免自触发闪烁。
- 因 Obsidian 不索引点目录（`.mistake-notebook`），vault 事件不会触发，另加 3 秒 stat 指纹轮询兜底外部修改（同步落盘、另一窗口写入、手工改 JSON）。
- 跨天自动重算：新增次日零点定时器，窗口聚焦 / 30 分钟扫描时也检测日期变化；有变化即重画，保证“近 7/30/90 天”窗口右端点始终是今天。
- 学习分析工具栏移除“统计至 X”文案（区间按钮已表达窗口），保留全库待复习 / 顽固计数。
- 涉及文件：`src/mistake-notebook/view.ts`、`README.md`、`tests/ui-hygiene.mjs`、`tests/obsidian-ui-smoke.mjs`。

## 2026-12-25

### 移除学习分析三个指标卡片

- 删除「首次作答正确率」「复习保持率」「本期错题」三张指标卡片及相关计算（`learningStats`）、样式（`.mn-metric-grid` / `.mn-metric`）和对应断言；学习分析页保留区间概览、薄弱知识点和下一步复习。
- 涉及文件：`src/mistake-notebook/view.ts`、`src/mistake-notebook/domain/analysis.ts`、`src/mistake-notebook/styles/analysis.css`、`README.md`、`tests/ui-hygiene.mjs`、`tests/obsidian-ui-smoke.mjs`。
