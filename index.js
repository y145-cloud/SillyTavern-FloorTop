/**
 * FloorTop — 本层首尾跳转
 *
 * A tiny floating control for SillyTavern and TauriTavern: the up action
 * scrolls back to the start of the message currently being read (the message
 * at the centre of the chat viewport), the down action scrolls to its end.
 * The pill can be dragged anywhere and remembers its position, including a
 * collapsed state docked to the left or right edge. Docking and expanding
 * keep the chosen vertical position instead of jumping back to the top.
 *
 * TauriTavern may virtualise #chat, so its ChatSurface owns scrolling. When
 * SillyTavern.getContext().scrollChatSurfaceTo() exists it is always used;
 * upstream SillyTavern has no such function, so the native #chat scroller is
 * used there instead.
 */

const WIDGET_ID = 'st-floor-top';
const STORAGE_KEY = 'st-floor-top:position:v1';
const EDGE_GAP = 10;
const DRAG_THRESHOLD = 6;
const VIEWPORT_MARGIN = 8;
const SNAP_THRESHOLD = 16;

const ICON_UP = `
<svg class="st-floor-top__icon" viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" focusable="false">
    <path d="M5 4h14M12 21V9M7 14l5-5 5 5" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`.trim();
const ICON_DOWN = `
<svg class="st-floor-top__icon" viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" focusable="false">
    <path d="M5 20h14M12 3v12M7 10l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`.trim();
const ICON_CHEVRON_LEFT = `
<svg class="st-floor-top__icon" viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" focusable="false">
    <path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`.trim();
const ICON_CHEVRON_RIGHT = `
<svg class="st-floor-top__icon" viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" focusable="false">
    <path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`.trim();

let widget = null;
let startButton = null;
let endButton = null;
let handleButton = null;
let badge = null;
let dockSide = 'right';
let rafId = 0;
let currentKey = null;
let dragState = null;
let suppressClick = false;
let suppressClickTimer = 0;
let chatObserver = null;
let chatAppearObserver = null;
let alignCheck = null;
let alignSeq = 0;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function getChat() {
    return document.getElementById('chat');
}

function getViewportSize() {
    const viewport = document.documentElement;
    return {
        width: viewport.clientWidth || window.innerWidth,
        height: viewport.clientHeight || window.innerHeight,
    };
}

function getContext() {
    try {
        const st = globalThis.SillyTavern;
        return typeof st?.getContext === 'function' ? st.getContext() : null;
    } catch (error) {
        return null;
    }
}

function scrollChat(chat, top, behavior) {
    const context = getContext();
    if (typeof context?.scrollChatSurfaceTo === 'function') {
        context.scrollChatSurfaceTo({ top, behavior });
        return 'surface';
    }
    chat.scrollTo({ top, behavior });
    return 'native';
}

function findFloorById(chat, id) {
    for (const child of chat.children) {
        if (child.classList?.contains('mes') && child.getAttribute('mesid') === id) {
            return child;
        }
    }
    return null;
}

function findNearestFloor(chat, y) {
    let best = null;
    let bestDistance = Infinity;
    for (const child of chat.children) {
        if (!child.classList?.contains('mes')) {
            continue;
        }
        const rect = child.getBoundingClientRect();
        if (rect.height <= 0) {
            continue;
        }
        let distance = 0;
        if (y < rect.top) {
            distance = rect.top - y;
        } else if (y > rect.bottom) {
            distance = y - rect.bottom;
        }
        if (distance < bestDistance) {
            bestDistance = distance;
            best = child;
            if (distance === 0) {
                break;
            }
        }
    }
    return best;
}

/**
 * The floor currently being read: the .mes covering the centre of the chat
 * viewport. Hit-testing is cheap even in huge non-virtualised chats; the
 * nearest-floor scan only runs when the centre lands in a gap.
 */
function findCurrentFloor(chat) {
    const chatRect = chat.getBoundingClientRect();
    if (chatRect.width <= 0 || chatRect.height <= 0) {
        return null;
    }
    const x = chatRect.left + chatRect.width / 2;
    const y = chatRect.top + chatRect.height / 2;
    const hits = typeof document.elementsFromPoint === 'function'
        ? document.elementsFromPoint(x, y)
        : [document.elementFromPoint(x, y)];
    for (const node of hits) {
        if (!node || typeof node.closest !== 'function') {
            continue;
        }
        const floor = node.closest('.mes');
        if (floor && floor.parentElement === chat) {
            return floor;
        }
    }
    return findNearestFloor(chat, y);
}

/* ------------------------------------------------------------------ */
/* Widget state                                                        */
/* ------------------------------------------------------------------ */

function setHidden(hidden) {
    if (!widget || widget.hidden === hidden) {
        return;
    }
    widget.hidden = hidden;
    if (hidden) {
        currentKey = null;
    }
}

function updateAccessibleName(id) {
    const suffix = id ? `（#${id}）` : '';
    const startLabel = `回到本层最开始${suffix}`;
    const endLabel = `跳到本层最后${suffix}`;
    const expandLabel = `展开楼层跳转${suffix}`;
    startButton.title = startLabel;
    startButton.setAttribute('aria-label', startLabel);
    endButton.title = endLabel;
    endButton.setAttribute('aria-label', endLabel);
    handleButton.title = expandLabel;
    handleButton.setAttribute('aria-label', expandLabel);
}

function updateWidget() {
    rafId = 0;
    if (!widget) {
        return;
    }

    const chat = getChat();
    const chatRect = chat?.getBoundingClientRect();
    let floor = null;

    if (chat && chatRect && chatRect.width > 0 && chatRect.height > 0) {
        for (const child of chat.children) {
            if (child.classList?.contains('mes')) {
                floor = findCurrentFloor(chat);
                break;
            }
        }
    }

    const shouldHide = !floor;
    const isRevealing = widget.hidden && !shouldHide;
    setHidden(shouldHide);
    if (shouldHide) {
        return;
    }

    const id = floor.getAttribute('mesid') ?? '';
    const badgeChanged = id !== currentKey;
    if (badgeChanged) {
        currentKey = id;
        badge.textContent = id ? `#${id}` : '';
        badge.hidden = !id;
        updateAccessibleName(id);
    }
    // The badge changes the pill's width, so clamp only after it is updated;
    // otherwise a position saved at the right edge can overflow the viewport.
    if (isRevealing || badgeChanged) {
        clampCustomPosition();
    }
}

function scheduleUpdate() {
    if (rafId) {
        return;
    }
    rafId = requestAnimationFrame(updateWidget);
}

/* ------------------------------------------------------------------ */
/* Scrolling                                                           */
/* ------------------------------------------------------------------ */

function jumpToFloor(direction) {
    const chat = getChat();
    if (!chat) {
        return;
    }
    const floor = findCurrentFloor(chat);
    if (!floor) {
        return;
    }

    const chatRect = chat.getBoundingClientRect();
    const floorRect = floor.getBoundingClientRect();
    const maxScroll = Math.max(0, chat.scrollHeight - chat.clientHeight);
    const rawTop = direction === 'end'
        ? chat.scrollTop + (floorRect.bottom - chatRect.bottom) + EDGE_GAP
        : chat.scrollTop + (floorRect.top - chatRect.top) - EDGE_GAP;
    const top = Math.min(Math.max(0, rawTop), maxScroll);
    const reduceMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    const behavior = reduceMotion ? 'auto' : 'smooth';
    const willMove = Math.abs(top - chat.scrollTop) > 1;
    const usedSurface = scrollChat(chat, top, behavior);

    flash();
    cancelAlignCheck();

    // Virtualised chats can adjust offsets while off-screen items are
    // measured. One quiet correction pass keeps the requested edge aligned;
    // upstream SillyTavern does not virtualise, so it is skipped there.
    const id = floor.getAttribute('mesid');
    if (usedSurface === 'surface' && id !== null && id !== '' && willMove && top < maxScroll - 1) {
        scheduleAlignCheck(chat, id, direction);
    }
}

function cancelAlignCheck() {
    alignSeq += 1;
    if (!alignCheck) {
        return;
    }
    const record = alignCheck;
    alignCheck = null;
    clearTimeout(record.timer);
    record.chat.removeEventListener('scrollend', record.onScrollEnd);
    for (const stop of record.stops) {
        record.chat.removeEventListener(stop.type, stop.handler, true);
    }
}

function scheduleAlignCheck(chat, floorId, direction) {
    cancelAlignCheck();
    const seq = alignSeq;
    let record = null;

    const cleanup = () => {
        clearTimeout(record.timer);
        chat.removeEventListener('scrollend', record.onScrollEnd);
        for (const stop of record.stops) {
            chat.removeEventListener(stop.type, stop.handler, true);
        }
        if (alignCheck === record) {
            alignCheck = null;
        }
    };

    const dismiss = () => {
        if (record.done) {
            return;
        }
        record.done = true;
        cleanup();
    };

    const align = () => {
        if (record.done) {
            return;
        }
        record.done = true;
        cleanup();
        if (seq !== alignSeq) {
            return;
        }
        const floor = findFloorById(chat, floorId);
        if (!floor) {
            return;
        }
        const maxScroll = Math.max(0, chat.scrollHeight - chat.clientHeight);
        if (chat.scrollTop >= maxScroll - 1) {
            return; // already at the very bottom; the floor cannot go higher
        }
        const chatRect = chat.getBoundingClientRect();
        const floorRect = floor.getBoundingClientRect();
        const delta = direction === 'end'
            ? (floorRect.bottom - chatRect.bottom) + EDGE_GAP
            : (floorRect.top - chatRect.top) - EDGE_GAP;
        if (Math.abs(delta) < 2) {
            return;
        }
        const target = Math.min(Math.max(0, chat.scrollTop + delta), maxScroll);
        if (Math.abs(target - chat.scrollTop) < 2) {
            return;
        }
        scrollChat(chat, target, 'auto');
    };

    record = {
        chat,
        done: false,
        timer: 0,
        onScrollEnd: () => {
            clearTimeout(record.timer);
            record.timer = setTimeout(align, 120);
        },
        stops: ['wheel', 'touchstart', 'pointerdown', 'keydown'].map((type) => ({ type, handler: dismiss })),
    };

    for (const stop of record.stops) {
        chat.addEventListener(stop.type, stop.handler, { capture: true, passive: true });
    }
    chat.addEventListener('scrollend', record.onScrollEnd);
    record.timer = setTimeout(record.onScrollEnd, 3200);
    alignCheck = record;
}

/* ------------------------------------------------------------------ */
/* Positioning and dragging                                            */
/* ------------------------------------------------------------------ */

function isCollapsed() {
    return Boolean(widget?.classList.contains('is-collapsed'));
}

function clampPosition(left, top) {
    const { width, height } = getViewportSize();
    // Keep the control in the chat area instead of letting it slide under the
    // SillyTavern top bar (which would hide it and make it hard to grab).
    const chatTop = getChat()?.getBoundingClientRect().top;
    const minTop = Number.isFinite(chatTop) && chatTop > 0 ? chatTop + VIEWPORT_MARGIN : VIEWPORT_MARGIN;
    const maxTop = Math.max(minTop, height - widget.offsetHeight - VIEWPORT_MARGIN);
    const clampedTop = Math.min(Math.max(top, minTop), maxTop);
    if (isCollapsed()) {
        return {
            left: dockSide === 'left' ? 0 : Math.max(0, width - widget.offsetWidth),
            top: clampedTop,
        };
    }
    const maxLeft = Math.max(VIEWPORT_MARGIN, width - widget.offsetWidth - VIEWPORT_MARGIN);
    return {
        left: Math.min(Math.max(left, VIEWPORT_MARGIN), maxLeft),
        top: clampedTop,
    };
}

function placeAt(left, top) {
    const pos = clampPosition(left, top);
    widget.style.left = `${Math.round(pos.left)}px`;
    widget.style.top = `${Math.round(pos.top)}px`;
    widget.style.right = 'auto';
    widget.style.bottom = 'auto';
}

function placeFree(left, top) {
    const { width, height } = getViewportSize();
    const maxLeft = Math.max(0, width - widget.offsetWidth);
    const maxTop = Math.max(0, height - widget.offsetHeight);
    widget.style.left = `${Math.round(Math.min(Math.max(left, 0), maxLeft))}px`;
    widget.style.top = `${Math.round(Math.min(Math.max(top, 0), maxTop))}px`;
    widget.style.right = 'auto';
    widget.style.bottom = 'auto';
}

function setDockState(collapsed, side) {
    if (!widget || !handleButton) {
        return;
    }
    dockSide = side === 'left' ? 'left' : 'right';
    widget.classList.toggle('is-collapsed', Boolean(collapsed));
    widget.classList.toggle('is-docked-left', Boolean(collapsed) && dockSide === 'left');
    widget.classList.toggle('is-docked-right', Boolean(collapsed) && dockSide === 'right');
    handleButton.innerHTML = dockSide === 'left' ? ICON_CHEVRON_RIGHT : ICON_CHEVRON_LEFT;
    updateAccessibleName(currentKey ?? '');
}

function collapseToSide(side, top) {
    if (!widget) {
        return;
    }
    const currentTop = Number.isFinite(top) ? top : widget.getBoundingClientRect().top;
    setDockState(true, side);
    // Only the horizontal axis is docked: keep the vertical position so the
    // tab never jumps to the top by itself.
    placeAt(0, currentTop);
}

function expandWidget() {
    if (!widget || !isCollapsed()) {
        return;
    }
    const top = widget.getBoundingClientRect().top;
    const side = dockSide;
    setDockState(false, side);
    placeAt(side === 'left' ? 0 : getViewportSize().width, top);
    savePosition();
    scheduleUpdate();
}

function settleAfterDrag() {
    if (!widget) {
        return;
    }
    const rect = widget.getBoundingClientRect();
    const { width } = getViewportSize();
    if (isCollapsed()) {
        const side = rect.left + rect.width / 2 < width / 2 ? 'left' : 'right';
        collapseToSide(side, rect.top);
        return;
    }
    const leftDistance = rect.left;
    const rightDistance = width - rect.right;
    if (Math.min(leftDistance, rightDistance) <= SNAP_THRESHOLD) {
        collapseToSide(leftDistance <= rightDistance ? 'left' : 'right', rect.top);
    } else {
        placeAt(rect.left, rect.top);
    }
}

function clampCustomPosition() {
    if (!widget || widget.hidden || !widget.style.left) {
        return;
    }
    const rect = widget.getBoundingClientRect();
    placeAt(rect.left, rect.top);
}

function restorePosition() {
    let pos = null;
    try {
        pos = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    } catch (error) {
        pos = null;
    }
    if (pos && Number.isFinite(pos.left) && Number.isFinite(pos.top)) {
        setDockState(Boolean(pos.collapsed), pos.side === 'left' ? 'left' : 'right');
        widget.style.left = `${pos.left}px`;
        widget.style.top = `${pos.top}px`;
        widget.style.right = 'auto';
        widget.style.bottom = 'auto';
    }
}

function savePosition() {
    const rect = widget.getBoundingClientRect();
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
            left: Math.round(rect.left),
            top: Math.round(rect.top),
            collapsed: isCollapsed(),
            side: dockSide,
        }));
    } catch (error) {
        // Position memory is a convenience; storage may be unavailable.
    }
}

function onPointerDown(event) {
    if (dragState || (event.pointerType === 'mouse' && event.button !== 0)) {
        return;
    }
    if (suppressClick) {
        suppressClick = false;
        clearTimeout(suppressClickTimer);
    }
    const actionButton = event.target.closest?.('button[data-action]');
    const rect = widget.getBoundingClientRect();
    dragState = {
        pointerId: event.pointerId,
        captureTarget: actionButton ?? widget,
        startX: event.clientX,
        startY: event.clientY,
        left: rect.left,
        top: rect.top,
        moved: false,
    };
    try {
        dragState.captureTarget.setPointerCapture(event.pointerId);
    } catch (error) {
        // Without capture, drags still work while the pointer stays on the pill.
    }
}

function onPointerMove(event) {
    if (!dragState || event.pointerId !== dragState.pointerId) {
        return;
    }
    const dx = event.clientX - dragState.startX;
    const dy = event.clientY - dragState.startY;
    if (!dragState.moved) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) {
            return;
        }
        dragState.moved = true;
        widget.classList.add('is-dragging');
    }
    if (event.cancelable) {
        event.preventDefault();
    }
    placeFree(dragState.left + dx, dragState.top + dy);
}

function onPointerUp(event) {
    if (!dragState || event.pointerId !== dragState.pointerId) {
        return;
    }
    const { moved, captureTarget } = dragState;
    dragState = null;
    widget.classList.remove('is-dragging');
    try {
        captureTarget.releasePointerCapture(event.pointerId);
    } catch (error) {
        // Ignore: capture may already be released by the browser.
    }
    if (moved) {
        suppressClick = true;
        clearTimeout(suppressClickTimer);
        suppressClickTimer = setTimeout(() => {
            suppressClick = false;
        }, 500);
        settleAfterDrag();
        savePosition();
    }
}

function flash() {
    if (!widget) {
        return;
    }
    widget.classList.remove('is-flash');
    void widget.offsetWidth;
    widget.classList.add('is-flash');
    setTimeout(() => widget?.classList.remove('is-flash'), 600);
}

function onClick(event) {
    if (suppressClick) {
        suppressClick = false;
        clearTimeout(suppressClickTimer);
        event.preventDefault();
        event.stopPropagation();
        return;
    }
    const action = event.target.closest?.('button[data-action]')?.dataset.action;
    if (action === 'expand') {
        expandWidget();
        return;
    }
    if (isCollapsed()) {
        return;
    }
    if (action === 'start' || action === 'end') {
        jumpToFloor(action);
    }
}

/* ------------------------------------------------------------------ */
/* Observers                                                           */
/* ------------------------------------------------------------------ */

function onChatScroll(event) {
    const target = event.target;
    if (target && target.id === 'chat') {
        scheduleUpdate();
    }
}

function onResize() {
    clampCustomPosition();
    scheduleUpdate();
}

function observeChat() {
    const chat = getChat();
    if (!chat) {
        return false;
    }
    chatObserver?.disconnect();
    chatObserver = new MutationObserver(scheduleUpdate);
    chatObserver.observe(chat, {
        childList: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'hidden'],
    });
    scheduleUpdate();
    return true;
}

function bindContextEvents() {
    try {
        const context = getContext();
        const chatChanged = context?.eventTypes?.CHAT_CHANGED;
        if (chatChanged && typeof context.eventSource?.on === 'function') {
            context.eventSource.on(chatChanged, () => {
                cancelAlignCheck();
                scheduleUpdate();
            });
        }
    } catch (error) {
        // The DOM observers keep the widget in sync even without the event bus.
    }
}

function buildWidget() {
    widget = document.createElement('div');
    widget.id = WIDGET_ID;
    widget.className = 'st-floor-top';
    widget.hidden = true;
    widget.setAttribute('role', 'group');
    widget.setAttribute('aria-label', '楼层跳转');
    widget.innerHTML = `
        <button type="button" class="st-floor-top__action st-floor-top__action--start" data-action="start" aria-label="回到本层最开始" title="回到本层最开始">${ICON_UP}<span class="st-floor-top__badge" hidden></span></button>
        <button type="button" class="st-floor-top__action st-floor-top__action--end" data-action="end" aria-label="跳到本层最后" title="跳到本层最后">${ICON_DOWN}</button>
        <button type="button" class="st-floor-top__action st-floor-top__handle" data-action="expand" aria-label="展开楼层跳转" title="展开楼层跳转">${ICON_CHEVRON_LEFT}</button>`;
    document.body.appendChild(widget);
    startButton = widget.querySelector('[data-action="start"]');
    endButton = widget.querySelector('[data-action="end"]');
    handleButton = widget.querySelector('.st-floor-top__handle');
    badge = widget.querySelector('.st-floor-top__badge');

    restorePosition();

    widget.addEventListener('click', onClick);
    widget.addEventListener('pointerdown', onPointerDown);
    widget.addEventListener('pointermove', onPointerMove);
    widget.addEventListener('pointerup', onPointerUp);
    widget.addEventListener('pointercancel', onPointerUp);
}

function boot() {
    // Guard against a second copy of the module being loaded in the same page.
    if (document.getElementById(WIDGET_ID)) {
        return;
    }
    if (!document.body) {
        document.addEventListener('DOMContentLoaded', boot, { once: true });
        return;
    }

    buildWidget();

    if (!observeChat()) {
        chatAppearObserver = new MutationObserver(() => {
            if (observeChat()) {
                chatAppearObserver?.disconnect();
                chatAppearObserver = null;
            }
        });
        chatAppearObserver.observe(document.documentElement, { childList: true, subtree: true });
    }

    document.addEventListener('scroll', onChatScroll, { capture: true, passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    window.visualViewport?.addEventListener('resize', onResize, { passive: true });
    bindContextEvents();
    scheduleUpdate();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
    boot();
}
