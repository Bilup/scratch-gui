export default async ({ addon, console, msg }) => {
  const types = ["sound", "costume"];

  // 菜单触发器按钮和列表容器之间现在多了一层项容器 div，固定层数会数错；
  // 直接找列表容器（造型/声音列表）里的项数。
  const getItemCount = (ctx) => {
    const list = ctx.target.closest('[class*="selector_list-area"]');
    if (list) return list.children.length;
    return ctx.target.parentNode.parentNode.childElementCount;
  };

  addon.tab.createEditorContextMenu(
    (ctx) => {
      const target = addon.tab.traps.vm.editingTarget;
      if (ctx.type === "sound") {
        target.reorderSound(ctx.index, 0);
      } else {
        target.reorderCostume(ctx.index, 0);
      }
      queueMicrotask(() => {
        addon.tab.traps.vm.emitTargetsUpdate();
        addon.tab.traps.vm.runtime.emitProjectChanged();
        ctx.target.click();
      });
    },
    {
      types,
      position: "assetContextMenuAfterExport",
      order: 1,
      label: msg("top"),
      condition: (ctx) => ctx.index !== 0,
    }
  );
  addon.tab.createEditorContextMenu(
    (ctx) => {
      const target = addon.tab.traps.vm.editingTarget;
      if (ctx.type === "sound") {
        target.reorderSound(ctx.index, Infinity);
      } else {
        target.reorderCostume(ctx.index, Infinity);
      }
      queueMicrotask(() => {
        addon.tab.traps.vm.emitTargetsUpdate();
        addon.tab.traps.vm.runtime.emitProjectChanged();
        ctx.target.click();
      });
    },
    {
      types,
      position: "assetContextMenuAfterExport",
      order: 2,
      label: msg("bottom"),
      condition: (ctx) => ctx.index !== getItemCount(ctx) - 1,
    }
  );
};
