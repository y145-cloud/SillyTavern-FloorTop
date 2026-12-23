/**
 * FloorTop — 回到本层最开始
 *
 * A tiny floating control for SillyTavern and TauriTavern: click it and the
 * chat scrolls back to the top of the message currently being read (the
 * message at the centre of the chat viewport). The button can be dragged
 * anywhere and remembers its position.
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

const ICON_SVG = `
<svg class="st-floor-top__icon" viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" focusable="false">
    <path d="M5 4h14M12 21V9M7 14l5-5 5 5" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`.trim();

let widget = null;
let badge = null;
let rafId = 0;
let currentKey = null;
let dragState = null;
let suppressClick = false;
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
    const label = id ? `回到本层最开始（#${id}）` : '回到本层最开始';
    widget.title = label;
    widget.setAttribute('aria-label', label);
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

function jumpToFloorStart() {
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
    const rawTop = chat.scrollTop + (floorRect.top - chatRect.top) - EDGE_GAP;
    const top = Math.min(Math.max(0, rawTop), maxScroll);
    const reduceMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    const behavior = reduceMotion ? 'auto' : 'smooth';
    const usedSurface = scrollChat(chat, top, behavior);

    flash();
    cancelAlignCheck();

    // Virtualised chats can adjust offsets while off-screen items are
    // measured. One quiet correction pass keeps the floor's first line at the
    // top; upstream SillyTavern does not virtualise, so it is skipped there.
    const id = floor.getAttribute('mesid');
    if (usedSurface === 'surface' && id !== null && id !== '' && top < maxScroll - 1) {
        scheduleAlignCheck(chat, id);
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

function scheduleAlignCheck(chat, floorId) {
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
        const delta = (floorRect.top - chatRect.top) - EDGE_GAP;
        if (Math.abs(delta) < 2) {
            return;
        }
        scrollChat(chat, Math.min(Math.max(0, chat.scrollTop + delta), maxScroll), 'auto');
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

function clampPosition(left, top) {
    const viewport = document.documentElement;
    const width = viewport.clientWidth || window.innerWidth;
    const height = viewport.clientHeight || window.innerHeight;
    const maxLeft = Math.max(VIEWPORT_MARGIN, width - widget.offsetWidth - VIEWPORT_MARGIN);
    const maxTop = Math.max(VIEWPORT_MARGIN, height - widget.offsetHeight - VIEWPORT_MARGIN);
    return {
        left: Math.min(Math.max(left, VIEWPORT_MARGIN), maxLeft),
        top: Math.min(Math.max(top, VIEWPORT_MARGIN), maxTop),
    };
}

function placeAt(left, top) {
    const pos = clampPosition(left, top);
    widget.style.left = `${Math.round(pos.left)}px`;
    widget.style.top = `${Math.round(pos.top)}px`;
    widget.style.right = 'auto';
    widget.style.bottom = 'auto';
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
        }));
    } catch (error) {
        // Position memory is a convenience; storage may be unavailable.
    }
}

function onPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) {
        return;
    }
    const rect = widget.getBoundingClientRect();
    dragState = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        left: rect.left,
        top: rect.top,
        moved: false,
    };
    try {
        widget.setPointerCapture(event.pointerId);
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
    placeAt(dragState.left + dx, dragState.top + dy);
}

function onPointerUp(event) {
    if (!dragState || event.pointerId !== dragState.pointerId) {
        return;
    }
    const moved = dragState.moved;
    dragState = null;
    widget.classList.remove('is-dragging');
    try {
        widget.releasePointerCapture(event.pointerId);
    } catch (error) {
        // Ignore: capture may already be released by the browser.
    }
    if (moved) {
        suppressClick = true;
        setTimeout(() => {
            suppressClick = false;
        }, 0);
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
        event.preventDefault();
        return;
    }
    jumpToFloorStart();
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
    widget = document.createElement('button');
    widget.type = 'button';
    widget.id = WIDGET_ID;
    widget.className = 'st-floor-top';
    widget.hidden = true;
    widget.setAttribute('aria-label', '回到本层最开始');
    widget.title = '回到本层最开始';
    widget.innerHTML = `${ICON_SVG}<span class="st-floor-top__badge" hidden></span>`;
    document.body.appendChild(widget);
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
