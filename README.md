# FoilLab · 枪械涂装工坊

用 React、TypeScript、Vite 和 Three.js 实现的本地 CS2 饰品预览工具。默认方案为 AK-47 表面淬火，模板 661，磨损度 0.035，含 Titan、iBUYPOWER 和皇冠三张贴纸。

## 启动

建议使用 Node.js 22.12 或更高版本、pnpm 11，浏览器需要支持 WebGL 2 并启用硬件加速。尚未安装 pnpm 时先运行 `corepack enable`。

```sh
pnpm install
pnpm dev -- --host 127.0.0.1 --port 5173
```

打开 http://127.0.0.1:5173/ 。运行 `pnpm build` 做类型检查和打包，运行 `pnpm preview` 预览产物。请使用上面的 Vite 开发或预览服务。完整目录保存在本地，未缓存的模型和材质首次使用时通过服务按需获取。首次加载要解码贴图并编译着色器，软件渲染会慢一些。

## 操作

- 在「枪械」按武器类型和武器箱或收藏品筛选。输入皮肤名可以跨枪查找，点击匹配皮肤直接应用。切换枪械保留贴纸，位置回到对应枪型的默认锚点。刀具、手套和 C4 隐藏贴纸。
- 在「皮肤」筛选当前武器的涂装。可搜索中英文名称、涂装编号及来源。模板输入后回车或点外部生效，也可随机抽取。磨损度限制在该皮肤的范围内。不同涂装受模板影响的程度不同。
- 左键拖动枪身旋转，右键平移，滚轮缩放。点击右上角太阳图标在影棚、日光和霓虹三套灯光间切换。观察全息效果时可先放大贴纸，再上下转动枪身。
- 贴纸可按 Major、胶囊、材质和关键词组合筛选。选择 Major 后，胶囊列表只保留该赛事相关来源。2020 RMR 在非 Major 中。
- 点击贴纸库中的印花添加，最多五张，可重复。也可以先点下方空位。点击已有贴纸进入编辑，支持缩放、旋转、刮损和微调，直接拖动枪上的贴纸可定位。拖过 UV 岛边界或贴纸遮罩后图案可能只剩一部分，点「重置」可找回。
- 导入的 PNG、JPG、WebP 仅在浏览器处理，每张最多 12 MB，等比放进 512×512 画布。建议使用透明 PNG。导入图以普通贴纸呈现。
- 使用 ⌘Z / Ctrl+Z 撤销，加 Shift 重做。已选贴纸可用 Delete 或 Backspace 删除。
- 「保存方案」将枪械、皮肤、模板、磨损和贴纸参数写入当前来源的 localStorage。重新打开时从「我的方案」载入。视角和灯光属于临时预览设置。「导出图片」按当前视角和灯光生成 PNG，画面不含工具栏。

## 批量更新目录

运行 `pnpm catalog:sync` 从 ChainSkins 和 ByMykel 的公开数据更新目录。也可以运行 `pnpm catalog:sync -- <viewer目录> <zh-CN目录>` 从已有 JSON 离线生成。前者包含 index、econ、stickers，后者包含 skins、stickers、crates。默认选品顺序在 `scripts/featured.json`，旧版三个模型及对应的皮肤序号保持不变。新版存档附带武器 ID 和涂装编号。

- `scripts/classify.mjs` 以武器定义编号和涂装编号关联皮肤，以贴纸内部 ID 关联赛事和胶囊。单件可对应多个箱子。没有直接归属的条目保留在「其他或未标注」。脚本检查重复 ID、分类引用、图标及磨损区间，不会逐一下载和渲染所有材质。
- 当前快照含 64 个模型、2,247 款有 3D 索引的涂装、56 款原版外观及 11,938 张贴纸。另有 PP-野牛「阿努比斯之审判」仅有图片。22 款涂装、11 张贴纸在中文表中没有匹配项。上游有些条目没有公开箱子或胶囊，保留其原始归属情况。全量目录也可能包含未在市场流通的样式。
- `server/assets.mjs` 同时供 Vite 开发及预览服务使用。优先使用已有文件，对缺失资源按需从固定上游请求，合并重复下载，缓存至 `.asset-cache/`。该缓存不随构建发布。清理缓存会导致下次打开重新下载。上游不可访问时只有本地及已缓存资源可用。单独托管 dist 时，需要为 `/assets/extracted/` 和 `/source-icon/` 提供同等的服务。
- 中文物品及分类元数据来自 [ByMykel/CSGO-API](https://github.com/ByMykel/CSGO-API)，来源图标使用该项目关联的 Steam 图片和 [Counter-Strike Image Tracker](https://github.com/ByMykel/counter-strike-image-tracker)。均为社区整理的数据。

## 目录与数据

- `public/catalog.json` 保存模型、皮肤、贴纸、来源和预览图路径，`server/images.json` 保存来源图标映射。
- `src/scene/Studio.ts` 管理渲染、相机、灯光、装载队列、附着点和图片导出。
- `src/lib/` 从 [ChainSkins/cs2-3d-viewer](https://github.com/ChainSkins/cs2-3d-viewer) 选取并适配材质、几何和贴纸处理代码。保留 [MIT 许可](src/lib/LICENSE)。本项目调整了纹理缓存与释放、拖动和轨道控制的事件分发、自定义图片加载和材质更新。
- `public/assets/extracted/` 是从该项目文档列出的 [资源服务](https://3dassets.chainskins.net/) 取得的局部游戏数据，包含 GLB 模型、WebP 纹理、材质参数、预览图和转换后的着色器。处理时裁剪了贴纸目录。请保留目录结构。
- `src/App.tsx`、`src/Panels.tsx` 和 `src/history.ts` 分别管理工坊、选品编辑与方案历史。

## 材质来源与精度

[Valve Workshop Resources](https://www.counter-strike.net/workshop/workshopresources) 提供作者工具与示例。本项目实际运行时使用的是由 ChainSkins 转换、整理的 CS2 游戏资源。表面淬火采用 aq_oiled 涂装与模型遮罩，按模板重算图案变换，再把磨损、粗糙度和金属度等信息合成到枪身。全息贴纸通过特效遮罩、光谱纹理、法线和观察方向计算变色。

网页渲染使用 Three.js 及自设灯光。WebGL 材质转换、纹理尺寸上限、色调映射和光照都会影响观感，未通过游戏客户端逐像素校准。AK-47 弹匣和 Desert Eagle 套筒上的第五个贴纸位是为预览设置的起始点。

此原型与 Valve、BUFF 无隶属或背书关系。CS2 名称、游戏模型、材质、着色器和贴纸设计归各自权利人所有。开源渲染代码的许可不涵盖这些游戏资源。当前交付供本地预览，公开分发或商业使用前请另行核实资源授权。
