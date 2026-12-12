const TAB_DRAG_THRESHOLD = 5;
const TAB_REORDER_HYSTERESIS = 1;
const TAB_ANIMATION_DURATION = 150;

let dragState = null;
const repositionAnimations = new Map();
let repositionAnimationFrame = 0;

function getLiveTabs(tabsContainer) {
  return Array.from(tabsContainer.children).filter(
    (element) => element.classList.contains('tab') && !element.classList.contains('closing')
  );
}

function getRepositionableElements(tabsContainer) {
  return Array.from(tabsContainer.children).filter((element) => (
    (element.classList.contains('tab') && !element.classList.contains('closing')) ||
    element.classList.contains('tab-divider')
  ));
}

function getLayoutLeft(element, tabsContainer) {
  return tabsContainer.getBoundingClientRect().left + element.offsetLeft - tabsContainer.scrollLeft;
}

function getAnimationProgress(animation, now) {
  const progress = Math.min(1, Math.max(0, (now - animation.startTime) / TAB_ANIMATION_DURATION));
  return 1 - (1 - progress) ** 2;
}

function getAnimatedLeft(animation, now) {
  const progress = getAnimationProgress(animation, now);
  return animation.fromLeft + (animation.toLeft - animation.fromLeft) * progress;
}

function getVisualLeft(element, tabsContainer, now) {
  const animation = repositionAnimations.get(element);
  if (!animation) return element.getBoundingClientRect().left;

  const currentLeft = getAnimatedLeft(animation, now);
  const layoutLeft = getLayoutLeft(element, tabsContainer);
  if (Math.abs(layoutLeft - animation.toLeft) > 0.5) {
    animation.fromLeft = currentLeft;
    animation.toLeft = layoutLeft;
    animation.startTime = now;
  }
  return currentLeft;
}

function finishRepositionAnimation(element, animation) {
  if (repositionAnimations.get(element) !== animation) return;

  repositionAnimations.delete(element);
  element.style.translate = '';
  element.style.willChange = '';
  if (animation.isSettling) element.style.zIndex = '';
}

function cancelRepositionAnimation(element, resetPosition = true) {
  const animation = repositionAnimations.get(element);
  if (animation) repositionAnimations.delete(element);
  if (resetPosition) element.style.translate = '';
  element.style.willChange = '';
  if (animation?.isSettling) element.style.zIndex = '';
}

function updateRepositionAnimations(now) {
  repositionAnimationFrame = 0;

  for (const [element, animation] of repositionAnimations) {
    if (!element.isConnected ||
        element.parentElement !== animation.tabsContainer ||
        element.classList.contains('closing')) {
      finishRepositionAnimation(element, animation);
      continue;
    }

    const layoutLeft = getLayoutLeft(element, animation.tabsContainer);
    if (Math.abs(layoutLeft - animation.toLeft) > 0.5) {
      animation.fromLeft = getAnimatedLeft(animation, now);
      animation.toLeft = layoutLeft;
      animation.startTime = now;
    }

    if (now - animation.startTime >= TAB_ANIMATION_DURATION) {
      finishRepositionAnimation(element, animation);
      continue;
    }

    const visualLeft = getAnimatedLeft(animation, now);
    element.style.translate = `${visualLeft - layoutLeft}px 0px`;
  }

  if (repositionAnimations.size > 0) {
    repositionAnimationFrame = requestAnimationFrame(updateRepositionAnimations);
  }
}

function scheduleRepositionAnimations() {
  if (!repositionAnimationFrame && repositionAnimations.size > 0) {
    repositionAnimationFrame = requestAnimationFrame(updateRepositionAnimations);
  }
}

function animateElementToPosition(element, tabsContainer, fromLeft, toLeft, now, isSettling = false) {
  const activeAnimation = repositionAnimations.get(element);
  if (activeAnimation &&
      activeAnimation.tabsContainer === tabsContainer &&
      Math.abs(activeAnimation.toLeft - toLeft) <= 0.5) {
    return;
  }

  cancelRepositionAnimation(element, false);

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
  if (reducedMotion || !Number.isFinite(fromLeft) || Math.abs(fromLeft - toLeft) <= 0.5) {
    element.style.translate = '';
    element.style.willChange = '';
    if (isSettling) element.style.zIndex = '';
    return;
  }

  const animation = {
    fromLeft,
    toLeft,
    startTime: now,
    tabsContainer,
    isSettling
  };
  repositionAnimations.set(element, animation);
  element.style.willChange = 'translate';
  element.style.translate = `${fromLeft - getLayoutLeft(element, tabsContainer)}px 0px`;
  scheduleRepositionAnimations();
}

function setDraggedTabPosition(state, clientX) {
  const desiredLeft = clientX - state.grabOffsetX;
  const tabLayoutLeft = getLayoutLeft(state.draggedTab, state.tabsContainer);
  state.draggedTab.style.translate = `${desiredLeft - tabLayoutLeft}px 0px`;
}

function animateReorderedElements(state, visualPositions) {
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
  const elements = getRepositionableElements(state.tabsContainer)
    .filter((element) => element !== state.draggedTab);
  const now = performance.now();

  for (const [element, animation] of repositionAnimations) {
    if (animation.tabsContainer === state.tabsContainer &&
        (!element.isConnected ||
         element.parentElement !== state.tabsContainer ||
         element.classList.contains('closing'))) {
      finishRepositionAnimation(element, animation);
    }
  }

  elements.forEach((element) => {
    const visualLeft = visualPositions.get(element);
    if (!Number.isFinite(visualLeft)) {
      cancelRepositionAnimation(element);
      return;
    }

    const layoutLeft = getLayoutLeft(element, state.tabsContainer);
    if (reducedMotion) {
      cancelRepositionAnimation(element);
      return;
    }
    animateElementToPosition(element, state.tabsContainer, visualLeft, layoutLeft, now);
  });
}

function moveDraggedTabToIndex(state, targetIndex) {
  if (targetIndex === state.currentIndex) return;

  const now = performance.now();
  const visualPositions = new Map(
    getRepositionableElements(state.tabsContainer)
      .filter((element) => element !== state.draggedTab)
      .map((element) => [element, getVisualLeft(element, state.tabsContainer, now)])
  );
  const targetTab = state.tabs[targetIndex];

  if (targetIndex > state.currentIndex) {
    state.tabsContainer.insertBefore(state.draggedTab, targetTab.nextElementSibling);
  } else {
    state.tabsContainer.insertBefore(state.draggedTab, targetTab);
  }

  state.tabs.splice(state.currentIndex, 1);
  state.tabs.splice(targetIndex, 0, state.draggedTab);
  state.currentIndex = targetIndex;

  window.updateTabDividers();
  animateReorderedElements(state, visualPositions);
}

function findTargetIndex(state, draggedCenter, draggedWidth, direction) {
  let targetIndex = state.currentIndex;

  if (direction > 0) {
    while (targetIndex < state.tabs.length - 1) {
      const neighbor = state.tabs[targetIndex + 1];
      const midpoint = getLayoutLeft(neighbor, state.tabsContainer) + neighbor.offsetWidth / 2;
      const naturalThreshold = midpoint - draggedWidth / 2 + TAB_REORDER_HYSTERESIS;
      const threshold = state.reorderLock?.direction === 'left' &&
          state.reorderLock.neighbor === neighbor
        ? state.reorderLock.threshold + TAB_REORDER_HYSTERESIS
        : naturalThreshold;
      if (draggedCenter <= threshold) break;
      targetIndex += 1;
      state.reorderLock = { neighbor, direction: 'right', threshold };
    }
  } else if (direction < 0) {
    while (targetIndex > 0) {
      const neighbor = state.tabs[targetIndex - 1];
      const midpoint = getLayoutLeft(neighbor, state.tabsContainer) + neighbor.offsetWidth / 2;
      const naturalThreshold = midpoint + draggedWidth / 2 - TAB_REORDER_HYSTERESIS;
      const threshold = state.reorderLock?.direction === 'right' &&
          state.reorderLock.neighbor === neighbor
        ? state.reorderLock.threshold - TAB_REORDER_HYSTERESIS
        : naturalThreshold;
      if (draggedCenter >= threshold) break;
      targetIndex -= 1;
      state.reorderLock = { neighbor, direction: 'left', threshold };
    }
  }

  return targetIndex;
}

function handleTabPointerDown(event) {
  if ((event.pointerType === 'mouse' && event.button !== 0) || event.target.closest('.tab-close')) return;

  const tab = event.target.closest('.tab');
  if (!tab || tab.classList.contains('closing')) return;

  const tabId = tab.dataset.tabId;
  if (tabId !== (window.activeTabId || 'newtab')) {
    window.setActiveTab(tabId);
  }

  const tabsContainer = tab.parentElement;
  const tabs = getLiveTabs(tabsContainer);
  const tabRect = tab.getBoundingClientRect();
  dragState = {
    pointerId: event.pointerId,
    isDragging: false,
    draggedTab: tab,
    draggedTabId: tabId,
    tabsContainer,
    tabs,
    startX: event.clientX,
    currentX: event.clientX,
    grabOffsetX: event.clientX - tabRect.left,
    currentIndex: tabs.indexOf(tab),
    reorderLock: null
  };

  document.addEventListener('pointermove', handleTabPointerMove, { passive: false });
  document.addEventListener('pointerup', handleTabPointerUp);
  document.addEventListener('pointercancel', handleTabPointerUp);
  window.addEventListener('blur', handleTabPointerUp);
  event.preventDefault();
}

function handleTabPointerMove(event) {
  if (!dragState || event.pointerId !== dragState.pointerId) return;

  const state = dragState;
  const previousX = state.currentX;
  state.currentX = event.clientX;
  const direction = Math.sign(state.currentX - previousX);

  if (!state.isDragging && Math.abs(state.currentX - state.startX) > TAB_DRAG_THRESHOLD) {
    state.isDragging = true;
    cancelRepositionAnimation(state.draggedTab);
    state.draggedTab.classList.add('dragging');
    state.draggedTab.style.willChange = 'translate';
    document.body.classList.add('dragging');
    try {
      state.draggedTab.setPointerCapture(event.pointerId);
    } catch (error) {
      if (error.name !== 'NotFoundError') throw error;
    }
  }

  if (!state.isDragging) return;

  setDraggedTabPosition(state, state.currentX);
  const draggedWidth = state.draggedTab.offsetWidth;
  const draggedCenter = state.currentX - state.grabOffsetX + draggedWidth / 2;
  const targetIndex = findTargetIndex(state, draggedCenter, draggedWidth, direction);
  moveDraggedTabToIndex(state, targetIndex);
  setDraggedTabPosition(state, state.currentX);
  event.preventDefault();
}

function settleDraggedTab(state, reducedMotion) {
  const tab = state.draggedTab;
  const fromLeft = tab.getBoundingClientRect().left;
  const toLeft = getLayoutLeft(tab, state.tabsContainer);
  tab.classList.remove('dragging');
  tab.style.zIndex = '1000';

  if (reducedMotion) {
    cancelRepositionAnimation(tab);
    tab.style.zIndex = '';
    tab.style.willChange = '';
    return;
  }

  animateElementToPosition(tab, state.tabsContainer, fromLeft, toLeft, performance.now(), true);
}

function handleTabPointerUp(event) {
  if (!dragState || (event.pointerId !== undefined && event.pointerId !== dragState.pointerId)) return;

  const state = dragState;
  dragState = null;
  document.removeEventListener('pointermove', handleTabPointerMove);
  document.removeEventListener('pointerup', handleTabPointerUp);
  document.removeEventListener('pointercancel', handleTabPointerUp);
  window.removeEventListener('blur', handleTabPointerUp);
  document.body.classList.remove('dragging');

  if (!state.isDragging) return;

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
  settleDraggedTab(state, reducedMotion);
  window.updateTabDividers();
  window.saveTabsToStorage(true);
}

window.handleTabPointerDown = handleTabPointerDown;
