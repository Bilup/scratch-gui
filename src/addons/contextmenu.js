// This file is imported from
// https://github.com/ScratchAddons/ScratchAddons/blob/master/addon-api/content-script/contextmenu.js

/* eslint-disable */

import {createContextMenuIconElement, iconForAddonMessage} from "../lib/context-menu-icons";

let initialized = false;
let hasDynamicContextMenu = false;
let contextMenus = [];

const getFiber = (tab, element) => {
  const key = tab.traps.getInternalKey(element);
  return key ? element[key] : null;
};

// Walk up the React fiber chain and return the first class component instance
// whose props satisfy predicate. Component structure above a trigger differs
// between versions (wrapper elements, function components), so a fixed number
// of `.return` hops is not reliable anymore.
const findInstance = (fiber, predicate) => {
  while (fiber) {
    const instance = fiber.stateNode;
    if (instance && instance.props && predicate(instance)) return instance;
    fiber = fiber.return;
  }
  return null;
};

// The context menu is rendered either inline inside the trigger (old layout)
// or through a portal directly under <body> (components/context-menu usage in
// SpriteSelectorItem). In the latter case fall back to finding the portaled
// <nav> that belongs to this trigger.
const findContextMenuElement = (tab, ctxTarget) => {
  const trigger = findInstance(
    getFiber(tab, ctxTarget),
    (node) => typeof node.handleContextClick === "function" && typeof node.props.id === "string"
  );
  if (!trigger) return null;
  const menuId = trigger.props.id;
  const candidates = document.querySelectorAll("body > nav.react-contextmenu");
  for (const candidate of candidates) {
    if (candidate.dataset && candidate.dataset.contextMenuId === menuId) return candidate;
  }
  for (const candidate of candidates) {
    const menu = findInstance(
      getFiber(tab, candidate),
      (node) => typeof node.getMenuPosition === "function" && node.props.id === menuId
    );
    if (menu) return candidate;
  }
  return null;
};

const onReactContextMenu = function (e) {
  if (!e.target) return;
  const ctxTarget = e.target.closest(".react-contextmenu-wrapper");
  if (!ctxTarget) return;
  let ctxMenu = ctxTarget.querySelector("nav.react-contextmenu");
  let type;
  const extra = {};
  if (false && !ctxMenu && ctxTarget.closest(".monitor-overlay")) {
    // Monitors are rendered on document.body.
    // This is internal id which is different from the actual monitor ID.
    // Optional chain just to prevent crashes when they change the internal stuff.
    const mInternalId = ctxTarget[this.traps.getInternalKey(ctxTarget)]?.return?.stateNode?.props?.id;
    if (!mInternalId) return;
    ctxMenu = Array.prototype.find.call(
      document.querySelectorAll("body > nav.react-contextmenu"),
      (candidate) => candidate[this.traps.getInternalKey(candidate)]?.return?.stateNode?.props?.id === mInternalId
    );
    if (!ctxMenu) return;
    const props = ctxTarget[this.traps.getInternalKey(ctxTarget)]?.return?.return?.return?.stateNode?.props;
    if (!props) return;
    extra.monitorParams = props.params;
    extra.opcode = props.opcode;
    extra.itemId = props.id;
    extra.targetId = props.targetId;
    type = `monitor_${props.mode}`;
  } else {
    // SpriteSelectorItem which despite its name is used for costumes, sounds, backpacked script etc
    const item = findInstance(getFiber(this, ctxTarget), (node) => typeof node.props.dragType === "string");
    if (!item) return;
    type = item.props.dragType.toLowerCase();
    extra.name = item.props.name;
    extra.itemId = item.props.id;
    extra.index = item.props.index;
    if (!ctxMenu) ctxMenu = findContextMenuElement(this, ctxTarget);
  }
  if (!ctxMenu) return;
  const ctx = {
    menuItem: ctxMenu,
    target: ctxTarget,
    type,
    ...extra,
  };
  Array.from(ctxMenu.children).forEach((existing) => {
    if (existing.classList.contains("sa-ctx-menu")) existing.remove();
  });
  for (const item of hasDynamicContextMenu
    ? contextMenus.flatMap((menu) => (typeof menu === "function" ? menu(type, ctx) : menu))
    : contextMenus) {
    if (!item) continue;
    if (item.types && !item.types.some((itemType) => type === itemType)) continue;
    if (item.condition && !item.condition(ctx)) continue;
    const itemElem = document.createElement("div");
    const classes = ["context-menu_menu-item"];
    if (item.border) classes.push("context-menu_menu-item-bordered");
    if (item.dangerous) classes.push("context-menu_menu-item-danger");
    itemElem.className = this.scratchClass(...classes, {
      others: ["react-contextmenu-item", "sa-ctx-menu", item.className || ""],
    });
    const icon = createContextMenuIconElement(iconForAddonMessage(item.label) || "default");
    if (icon) itemElem.append(icon);
    const label = document.createElement("span");
    label.textContent = item.label;
    itemElem.append(label);
    this.displayNoneWhileDisabled(itemElem, {
      // 菜单项靠 .menu-item 的 flex 布局让图标与文字对齐；写成 block 会把 svg/span
      // 退化成行内排布，丢掉 gap 并错位，与原生 React 菜单项不一致。
      display: "flex",
    });

    itemElem.addEventListener("click", (e) => {
      e.stopPropagation();
      window.dispatchEvent(
        new CustomEvent("REACT_CONTEXTMENU_HIDE", {
          detail: {
            action: "REACT_CONTEXTMENU_HIDE",
          },
        })
      );
      item.callback(ctx);
    });

    this.appendToSharedSpace({
      space: item.position,
      order: item.order,
      scope: ctxMenu,
      element: itemElem,
    });
  }
  return;
};

const initialize = (tab) => {
  if (initialized) return;
  initialized = true;
  document.body.addEventListener("contextmenu", (e) => onReactContextMenu.call(tab, e), { capture: true });
};

export const addContextMenu = (tab, callback, opts) => {
  if (typeof opts === "undefined") {
    contextMenus.push(callback);
    hasDynamicContextMenu = true;
  } else {
    contextMenus.push({
      ...opts,
      callback,
    });
  }
  initialize(tab);
};
