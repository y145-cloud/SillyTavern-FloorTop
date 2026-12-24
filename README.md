# FloorTop — 本层首尾跳转

一个给 **SillyTavern** 和 **TauriTavern** 用的轻量悬浮按钮：**↑** 回到当前楼层的开头，**↓** 跳到当前楼层的结尾；拖到屏幕左右边缘会收成一个小把手，不占地方。纯前端、无依赖、无后端。

![FloorTop 悬浮按钮预览](assets/preview-v2.png)

贴边收起后（垂直位置会保留，不会自动跳到顶部）：

![FloorTop 贴边收起预览](assets/preview-collapsed.png)

## 功能

- 点击胶囊左侧的 **↑ #N**，把「当前正在看的那条消息」滚回视口顶部（顶部留 10px）；点击右侧的 **↓**，滚到这一层的结尾，让该层底部停在输入区上方约 10px 处。
- 「当前楼层」取聊天视口**中心**所在的那条消息（`#chat > .mes`）。↑ 上的 `#N` 与 SillyTavern 的楼层号一致。
- 没有消息时自动隐藏；切换聊天、增删消息或滚动时自动更新楼层号。
- 按住胶囊可拖动摆放，松手后记住位置（`localStorage`），窗口变化时自动收回到视口内。
- **贴边收起**：把胶囊拖到左/右边缘约 16px 内松手，它会贴边收成一个小把手；点击把手展开。收起和展开都**保留当前的上下位置**，不会自动跳到最上面。
- 收起后的把手可以上下拖动来选高度；拖过屏幕中线会贴到另一侧边缘。把手展开时也会靠边打开，收起/展开状态与高度都会被记住。
- 可移动范围会避开顶部栏（以聊天区域上沿为准），不会躲到顶栏下面拿不到。
- 颜色取自当前主题的 `--SmartTheme*` 变量；系统开启「减少动态效果」时不做平滑滚动。
- 适配 TauriTavern 的 ChatSurface：检测到 `SillyTavern.getContext().scrollChatSurfaceTo` 时优先调用它；普通 SillyTavern 则回退到原生 `#chat.scrollTo`。
- 针对 TauriTavern 虚拟化聊天：跳转结束后做一次静默对齐修正（开头和结尾都适用），避免长列表测量造成的偏移；用户一旦滚动、触摸或按键就取消修正。
- 不需要 jQuery，不发送网络请求，不读写聊天记录。

## 安装

### SillyTavern

1. 打开 Extensions（扩展）面板，选择「Install extension（安装扩展）」，粘贴仓库地址：

   ```text
   https://github.com/y145-cloud/SillyTavern-FloorTop
   ```

2. 安装完成后刷新页面，并在扩展列表中确认 **本层首尾跳转 (FloorTop)** 已启用。
3. 聊天区域出现消息时，按钮就在右下角。

也可以手动放置到以下任意位置，刷新即可：

- `data/default-user/extensions/SillyTavern-FloorTop/`
- `public/scripts/extensions/third-party/SillyTavern-FloorTop/`

目录里应直接是 `manifest.json`、`index.js`、`style.css`，不要再套一层文件夹。

### TauriTavern

- 在 TauriTavern 的扩展管理里用上面的 GitHub 地址安装。TT 的 Git 安装只接受匿名 `https` 地址，本仓库默认分支为 `main`。
- 或手动放入 `<data>/default-user/extensions/SillyTavern-FloorTop/`（local 扩展优先于同名 global 扩展）；global 目录是 `<data>/extensions/third-party/`。
- Windows 安装版的 `<data>` 根目录通常是 `%APPDATA%\com.tauritavern.client\data`；如果改过 `config.yaml` 里的 `dataRoot`，以实际配置为准。
- 放好后重启或刷新客户端，并在扩展列表中启用。无需额外配置，按钮会自动走 ChatSurface 的滚动接口。

### 更新

- SillyTavern：在扩展管理里更新，或在扩展目录中执行 `git pull`。
- TauriTavern：在扩展管理里点更新；离线手动放置的版本可替换文件或自行 `git pull`。

## 使用

- **↑**：回到当前楼层开头，即把该层顶部对齐到聊天视口顶部下方约 10px。
- **↓**：跳到当前楼层结尾，即把该层底部对齐到聊天视口底部上方约 10px（输入区上方）。
- **拖动**：按住胶囊拖动即可，位置会自动保存。
- **贴边收起**：把胶囊拖到左右边缘附近，松手就会收成小把手；点把手重新展开。把手拖到另一侧会换边停靠。
- **楼层号**：`#N` 是 SillyTavern 的消息序号（从 `#0` 开始）。它显示视口中心覆盖的那一层，而不是最早露头的那一层。
- 已经在该层开头或结尾（或已滚到聊天最顶部/最底部、无法再继续）时，点击对应按钮只闪一下提示，不滚动。
- 跳到很短的楼层后，视口中心可能落进相邻消息，胶囊随之显示新的 `#N`。这是「以视口中心定义本层」的正常结果。

## 已知限制

- 视口中心恰好落在两层之间的空隙时，取距离最近的一层。
- 超长楼层一次跳转只把所选边缘对齐到视口（↑ 对齐顶部、↓ 对齐底部），不会一次展示整层，这是预期行为。
- 只识别 `#chat` 的直接子消息节点（`#chat > .mes`），不处理嵌套容器里的消息节点；这与 ST / TT 的聊天结构一致。
- 依据 TauriTavern 2.4 的 `scrollChatSurfaceTo` 与虚拟化契约实现，并用模拟页面验证了两个方向的选择、调用与对齐补偿；未在 TauriTavern 的真实 WebView 里逐项手测。若将来 TT 改动聊天 DOM 投影或滚动宿主，可能需要适配。
- 未在移动端真机上测试；按钮使用 `position: fixed` 并计入 `safe-area-inset-*`。
- 只有拖到左右边缘 16px 内才会自动收起；想停在屏幕中间就把胶囊拖离边缘再松手。

## 工作原理

- **当前楼层**：对聊天视口中心调用 `document.elementsFromPoint`，取最近的 `.mes`；没有命中则取距离中心最近的 `.mes`。
- **滚动目标**：↑ 为 `chat.scrollTop + (floorRect.top - chatRect.top) - 10`，↓ 为 `chat.scrollTop + (floorRect.bottom - chatRect.bottom) + 10`；结果都限制在 `[0, chat.scrollHeight - chat.clientHeight]` 内。
- **执行滚动**：若存在 `scrollChatSurfaceTo`，传 `{ top, behavior }`；否则调用 `chat.scrollTo({ top, behavior })`。`behavior` 默认 `smooth`，系统要求减少动态效果时为 `auto`。
- **刷新节流**：监听 `#chat` 的 `scroll`（捕获）、聊天容器的 `MutationObserver`（childList / class / style / hidden）、`resize`、`visualViewport.resize` 以及 `CHAT_CHANGED`，经 `requestAnimationFrame` 合并更新。
- **TT 对齐补偿**：使用 ChatSurface 且目标不在底部时，在 `scrollend` 后等待 120ms 复查该层顶部偏移（↑）或底部偏移（↓）；偏差 ≥ 2px 就用 `auto` 修正一次。用户滚动、触摸、按下指针或按键，或者等待超过 3.2 秒，都会取消修正。
- **位置存储**：`localStorage['st-floor-top:position:v1']`，内容是 `{ "left", "top", "collapsed", "side" }`（像素 + 是否收起 + 停靠边）。旧版的 `{ "left", "top" }` 仍可直接读取。在开发者工具里删除这一项即可恢复默认位置。
- **贴边逻辑**：松手时若胶囊左右边缘距屏幕边缘 ≤ 16px，就按更近的一侧收起；收起宽度约 29px，展开时按该侧留 8px 边距。纵向位置在收起和展开之间原样保留；顶部统一钳制在聊天区域上沿下方 8px。

## 目录结构

```text
SillyTavern-FloorTop/
├─ manifest.json
├─ index.js
├─ style.css
├─ test-server.mjs         # 本地静态服务器
├─ test/mock.html          # 无依赖测试页
├─ assets/preview-v2.png
├─ assets/preview-collapsed.png
├─ LICENSE
└─ README.md
```

## 本地测试

扩展没有构建步骤，改完代码刷新页面即可生效；`node --check index.js` 可以检查语法。

在仓库根目录运行：

```text
node test-server.mjs
```

然后打开 `http://127.0.0.1:8130/test/mock.html`。页面模拟了 ST 的 `#chat`、顶部栏与输入区；在控制台执行下面的代码可以模拟 TauriTavern 的滚动接口：

```js
window.SillyTavern = {
  getContext: () => ({
    scrollChatSurfaceTo: (opts) => document.getElementById('chat').scrollTo(opts),
  }),
};
```

已做过的验证：

- mock 页（无头 Edge 真鼠标事件，36 项断言全部通过）：↑/↓ 的滚动方向与边缘对齐、拖动与点击抑制、位置保存与恢复、双按钮下的越界回收、贴边收起/展开且保留高度、收起把手上下拖动与换边、收起状态跨刷新恢复、顶栏避让、TT 滚动路径、TT 布局位移后的对齐补偿。
- SillyTavern 1.18.0 实际数据副本：角色与聊天加载、↑ 回到楼层顶部、短楼层对齐、楼层号显示、切换聊天时的更新。

## 更新日志

- **1.2.0**：新增贴边收起/展开（保留上下位置，不跳到顶部）；收起把手可拖动和换边；记住收起状态；移动范围避开顶部栏。
- **1.1.0**：新增 **↓ 跳到本层最后**；悬浮胶囊改为 ↑ / ↓ 双按钮，保留单击 ↑ 回到本层开头和拖动位置记忆。

## 许可

[MIT](LICENSE)
