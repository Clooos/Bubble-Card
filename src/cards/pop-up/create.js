import { tGlobal } from '../../tools/localize.js';
import { HOME_ASSISTANT_SURFACE_BACKGROUND, HOME_ASSISTANT_SURFACE_FILTER, getPopupStyleDefault, hasClassicHeader, effectiveButtonType, isHomeAssistantStyle } from "./style.js";
import { render } from "lit";
import { convertToRGBA } from "../../tools/style.js";
import { createElement, forwardHaptic } from "../../tools/utils.js";
import { resolveLegacyStackRoot } from "../../tools/ha-boundary.js";
import { handleButton } from "../../cards/button/index.js";
import { ensureNewSubButtonsSchemaObject } from "../../components/sub-button/utils.js";
import { getBackdrop, getThemeBackgroundColor } from "./backdrop.js";
import { navigateToPreviousPopup, openPopup, registerPopupContext, removeHash, resolvePopupHostElements, restorePopupHostLayout, suspendPopupHostLayout, syncPopupModeClasses, syncPopupPerformanceModeClasses } from "./helpers.js";
import { hideLegacyPopupContent } from './legacy.js';
import { renderPopupOnboarding } from './editor.js';
import { configurePopupSlideToClose } from './slide-to-close.js';
import styles from "./styles.css";

const CLOSE_ICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" role="img" aria-hidden="true" focusable="false"><title>close</title><path d="M19,6.41L17.59,5L12,10.59L6.41,5L5,6.41L10.59,12L5,17.59L6.41,19L12,13.41L17.59,19L19,17.59L13.41,12L19,6.41Z" /></svg>';
const PREVIOUS_ICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" role="img" aria-hidden="true" focusable="false"><title>arrow-left</title><path d="M20,11V13H8L13.5,18.5L12.08,19.92L4.16,12L12.08,4.08L13.5,5.5L8,11H20Z" /></svg>';

function _hasHeaderContent(context) {
  if (context.config.entity || context.config.name || context.config.icon) return true;
  const sub = context.config.sub_button;
  if (sub) {
    if (Array.isArray(sub)) return sub.length > 0;
    if (sub.main && sub.main.length > 0) return true;
    if (sub.bottom && sub.bottom.length > 0) return true;
  }
  return false;
}

function _appendIfMissing(parent, child) {
  if (!parent || !child || child.parentNode === parent) {
    return;
  }

  parent.appendChild(child);
}

function _bindHeaderButtonEvents(button, handler) {
  if (!button || button._bubbleHeaderButtonBound) {
    return;
  }

  const handleAction = (event) => {
    event?.stopPropagation();
    event?.preventDefault();
    handler();
    forwardHaptic("selection");
  };

  button.addEventListener("click", handleAction);
  button.addEventListener("touchend", handleAction);
  button.addEventListener("pointerdown", (event) => {
    event.stopPropagation();
    if (button.haRipple && typeof button.haRipple.startPress === 'function') {
      button.haRipple.startPress(event);
    }
  });
  button.addEventListener("pointerup", () => {
    if (button.haRipple && typeof button.haRipple.endPress === 'function') {
      button.haRipple.endPress();
    }
  });
  button.addEventListener("pointercancel", () => {
    if (button.haRipple && typeof button.haRipple.endPress === 'function') {
      button.haRipple.endPress();
    }
  });

  button._bubbleHeaderButtonBound = true;
}

function _createHeaderActionButton(buttonClassName, iconClassName, iconSvg) {
  const button = createElement("div", `bubble-header-action-button ${buttonClassName}`);
  const icon = createElement("span", `bubble-header-action-icon ${iconClassName}`);

  icon.innerHTML = iconSvg;
  button.appendChild(icon);
  button.haRipple = createElement("ha-ripple");
  button.appendChild(button.haRipple);

  return { button, icon };
}

function _configurePopupInteractionHandlers(context) {
  const closePopup = () => {
    removeHash(true);
  };

  context.closeOnEscape = (event) => {
    if (event.key === "Escape" && context.config.hash === location.hash) {
      closePopup();
    }
  };

  configurePopupSlideToClose(context, closePopup);
}

function _applyPopupVariables(context) {
  context.popUp.style.setProperty("--custom-height-offset-desktop", context.config.margin_top_desktop ?? "0px");
  context.popUp.style.setProperty("--custom-height-offset-mobile", context.config.margin_top_mobile ?? "0px");
  context.popUp.style.setProperty("--custom-margin", `-${context.config.margin ?? "7px"}`);

  const _isBackdropHidden = context.config.hide_backdrop;
  const _hasBackdropBlur = context.config.backdrop_blur && context.config.backdrop_blur !== "0";
  // The sheet of Home Assistant paints --ha-dialog-surface-background straight
  // and runs --ha-dialog-surface-backdrop-filter, which is none unless the theme
  // sets one. So that style starts from no blur of its own and no translucency,
  // where every other one keeps the Bubble defaults. A bg_blur or a bg_opacity
  // written by the user still wins over both.
  const _bgBlur = parseFloat(context.config.bg_blur ?? getPopupStyleDefault(context.config, "bg_blur"));

  // Avoids double backdrop-filter for performance
  let _popupBlurValue;
  if (!_isBackdropHidden && _hasBackdropBlur) {
    _popupBlurValue = "none";
  } else if (_bgBlur > 0) {
    _popupBlurValue = `blur(${_bgBlur}px)`;
  } else if (isHomeAssistantStyle(context.config) && context.config.bg_blur == null) {
    // The filter of the dialogs, so a theme with a translucent dialog surface
    // gets the blur that keeps it readable (#2713). Unset, it is none, which
    // costs nothing.
    _popupBlurValue = HOME_ASSISTANT_SURFACE_FILTER;
  } else {
    // A blur of 0 is still a backdrop-filter to the engine, which keeps the
    // render surface and the filter pass of a real one for a result nobody can
    // see. Traced on an Android WebView at 120Hz while the pop-up slides,
    // blur(0px) costs 11.5 render passes and 5.6ms of GPU per frame with peaks
    // at 8.6ms, against 10.5 passes, 4.0ms and 5.5ms with none, on a budget of
    // 8.3ms. It is also what the Home Assistant style asks for by default. The
    // shell keeps its stacking context and its containing block either way,
    // from its isolation and from its transform.
    _popupBlurValue = "none";
  }

  context.popUp.style.setProperty("--custom-popup-filter", _popupBlurValue);

  const shadowOpacity = Number(context.config.shadow_opacity ?? getPopupStyleDefault(context.config, 'shadow_opacity')) / 100;
  const normalizedShadowOpacity = Number.isFinite(shadowOpacity) ? shadowOpacity : 0;
  context.popUp.style.setProperty("--custom-shadow-opacity", normalizedShadowOpacity);
  context.popUp.classList.toggle("has-popup-shadow", normalizedShadowOpacity > 0);
}

function _createOrReusePopUpContainer(context) {
  const existingContainer = context.popUp.querySelector(".bubble-pop-up-container");
  if (existingContainer) {
    return existingContainer;
  }

  const popUpContainer = createElement("div");
  popUpContainer.classList.add("bubble-pop-up-container");

  let child = context.popUp.firstChild;
  while (child) {
    popUpContainer.appendChild(child);
    child = context.popUp.firstChild;
  }

  return popUpContainer;
}

function _setInitialVisibility(context) {
  if (context.config.background_update && context.config.hash !== location.hash) {
    context.popUp.style.display = "none";
    return;
  }

  if (context.config.hash === location.hash) {
    // Skip re-entrant openPopup call when shell is being created on-demand
    // during an open sequence (e.g. deferred standalone shell creation).
    // The outer openPopup call is already handling the open animation.
    if (context._standaloneShellCreating) {
      return;
    }
    openPopup(context, true);
    return;
  }

  if (context.isStandalonePopUp) {
    context.popUp.style.display = "";
    context.popUp.style.visibility = "";
    return;
  }

  hideLegacyPopupContent(context, 0);
}

export function renderHeaderButton(context) {
  if (!_hasHeaderContent(context) || !context.elements?.header) {
    return;
  }

  const originalSubButtons = context.config.sub_button;
  const originalButtonType = context.config.button_type;
  const originalTapAction = context.config.tap_action;
  const originalDoubleTapAction = context.config.double_tap_action;
  const originalHoldAction = context.config.hold_action;
  const originalButtonAction = context.config.button_action;
  const isClassicStyle = hasClassicHeader(context.config);

  try {
    if (originalSubButtons) {
      const sectioned = ensureNewSubButtonsSchemaObject(context.config);
      context.config.sub_button = { main: sectioned.main || [], bottom: [] };
    }

    if (isClassicStyle) {
      // Entity-based state styling, no background fill (overridden by CSS), and
      // the type the editor offers for this header, from the same place.
      // Disable all tap actions so neither the icon nor the card are interactive.
      context.config.button_type = effectiveButtonType(context.config);
      context.config.tap_action = { action: 'none' };
      context.config.double_tap_action = { action: 'none' };
      context.config.hold_action = { action: 'none' };
      context.config.button_action = '';
    }

    handleButton(context, context.elements.header);
  } finally {
    context.config.sub_button = originalSubButtons;
    if (isClassicStyle) {
      context.config.button_type = originalButtonType;
      context.config.tap_action = originalTapAction;
      context.config.double_tap_action = originalDoubleTapAction;
      context.config.hold_action = originalHoldAction;
      context.config.button_action = originalButtonAction;
    }
  }
}

function _attachScrollMaskListener(container) {
  if (!container || container._bubbleScrollMaskAdded) return;

  container.addEventListener('scroll', () => {
    if (!container.classList.contains('is-scrollable')) {
      container.classList.add('is-scrollable');
    }

    // A more info dialog fades a shadow in under its header the moment the
    // content leaves the top, and takes it away again when it comes back. One
    // property read on a listener that already runs, and the class is only
    // written when the answer actually changes, so a scroll costs nothing more
    // than it did.
    const scrolledFromTop = container.scrollTop > 0;
    if (scrolledFromTop !== container._bubbleScrolledFromTop) {
      container._bubbleScrolledFromTop = scrolledFromTop;
      container.closest('.bubble-pop-up')?.classList.toggle('is-scrolled', scrolledFromTop);
    }
  }, { passive: true });

  container._bubbleScrollMaskAdded = true;
}

export function createHeader(context) {
  const existingHeader = context.popUp?.querySelector(".bubble-header-container");
  const headerContainer = existingHeader || createElement("div", "bubble-header-container");
  const header = headerContainer.querySelector(".bubble-header") || createElement("div", "bubble-header");
  const buttonContainer = header.querySelector(".bubble-button-container") || createElement("div", "bubble-button-container");
  const headerActions = headerContainer.querySelector(".bubble-header-actions") || createElement("div", "bubble-header-actions");

  let previousButton = headerContainer.querySelector(".bubble-previous-button");
  let previousIcon = headerContainer.querySelector(".bubble-previous-icon");
  if (!previousButton) {
    const previousElements = _createHeaderActionButton(
      "bubble-previous-button previous-pop-up",
      "bubble-previous-icon",
      PREVIOUS_ICON_SVG
    );
    previousButton = previousElements.button;
    previousIcon = previousElements.icon;
  }

  let closeButton = headerContainer.querySelector(".bubble-close-button");
  let closeIcon = headerContainer.querySelector(".bubble-close-icon");
  if (!closeButton) {
    const closeElements = _createHeaderActionButton(
      "bubble-close-button close-pop-up",
      "bubble-close-icon",
      CLOSE_ICON_SVG
    );
    closeButton = closeElements.button;
    closeIcon = closeElements.icon;
  }

  headerContainer.setAttribute("id", "header-container");
  _appendIfMissing(header, buttonContainer);
  _appendIfMissing(headerContainer, header);
  _appendIfMissing(headerActions, previousButton);
  _appendIfMissing(headerActions, closeButton);
  _appendIfMissing(headerContainer, headerActions);

  _bindHeaderButtonEvents(previousButton, () => {
    navigateToPreviousPopup(context);
  });
  _bindHeaderButtonEvents(closeButton, () => {
    removeHash(true);
  });

  context.elements = {
    ...context.elements,
    previousIcon,
    previousButton,
    closeIcon,
    closeButton,
    buttonContainer,
    header,
    headerActions,
    headerContainer,
  };
}

// Inject the popup shell stylesheet (plus the empty custom-style tag) into
// the shell, once. This MUST run as soon as the shell element exists, even
// while shell creation itself is deferred: a shell that reaches the DOM
// without its stylesheet resolves unstyled (no fixed position, opacity 1),
// and the mode transitions then visibly animate it to its closed state when
// the styles finally land (raw flash, then "close", then open).
export function ensurePopupShellStyles(context) {
  if (!context.popUp) return;
  // Skip bare test stubs (real shell elements always have both).
  if (typeof context.popUp.querySelectorAll !== "function" || typeof context.popUp.appendChild !== "function") {
    return;
  }
  if (!context.elements) context.elements = {};

  const styleTags = context.popUp.querySelectorAll("style");
  if (!context.stylesAdded || styleTags.length === 0) {
    context.elements.customStyle = createElement("style");
    context.elements.style = createElement("style");
    context.elements.style.textContent = styles;
    context.popUp.appendChild(context.elements.customStyle);
    context.popUp.appendChild(context.elements.style);
    context.stylesAdded = true;
    return;
  }

  // Styles already in the shell (injected at boot or by a previous run):
  // keep the live nodes. Order is customStyle first, shell styles second.
  context.elements.customStyle = styleTags[0];
  context.elements.style = styleTags.length > 1 ? styleTags[1] : styleTags[0];
}

export function createStructure(context) {
  try {
    if (!context.popUp) return;

    ensurePopupShellStyles(context);

    if (!context.updatePopupColor) {
      context.updatePopupColor = () => {
        // Without a bg_color, the Home Assistant style wears the surface of the
        // dialogs, not the one of the cards: a theme may give cards a
        // translucent background the dialogs do not share (#2713).
        const dialogSurface = !context.config.bg_color && isHomeAssistantStyle(context.config);
        const color = context.config.bg_color || (dialogSurface ? HOME_ASSISTANT_SURFACE_BACKGROUND : getThemeBackgroundColor());
        const defaultOpacity = getPopupStyleDefault(context.config, 'bg_opacity');
        const opacity = Math.min(1, Math.max(0, (context.config.bg_opacity ?? defaultOpacity) / 100));
        const lightness = getPopupStyleDefault(context.config, 'bg_lightness');
        if (color === context._lastPopupBgColor && opacity === context._lastPopupBgOpacity) return;
        context._lastPopupBgColor = color;
        context._lastPopupBgOpacity = opacity;
        // Only the browser can resolve those variables, so a bg_opacity goes
        // through color-mix rather than through convertToRGBA.
        const withOpacity = (value) => dialogSurface
          ? (value === 1 ? color : `color-mix(in srgb, ${color} ${Math.round(value * 1000) / 10}%, transparent)`)
          : convertToRGBA(color, value, lightness);
        const rgbaColor = withOpacity(opacity);
        const fadeOpacity = Math.min(1, opacity * 0.65);
        const fadeColor = withOpacity(fadeOpacity);

        context.popUp.style.setProperty("--bubble-pop-up-background-color", rgbaColor);
        context.popUp.style.setProperty("--bubble-pop-up-fade-color", fadeColor);
      };
    }

    context.updatePopupColor();

    // Written inline, so it beats any stylesheet: the default has to be chosen
    // here rather than in the style block. wa-dialog sizes itself from
    // --ha-dialog-width-md (ha-dialog.ts:345), which is what the Home Assistant
    // style follows. A width_desktop of the user still wins over both.
    context.popUp.style.setProperty("--desktop-width", context.config.width_desktop ?? getPopupStyleDefault(context.config, "width_desktop"));
    syncPopupModeClasses(context.popUp, context.config);
    syncPopupPerformanceModeClasses(context.popUp, context.config);
    _configurePopupInteractionHandlers(context);

    context.elements.popUpContainer = _createOrReusePopUpContainer(context);
    _attachScrollMaskListener(context.elements.popUpContainer);
    context.popUpBackground = context.popUp.querySelector(".bubble-pop-up-background") || createElement("div", "bubble-pop-up-background");
    context.popUpBackground.querySelector('.bubble-pop-up-blur-layer')?.remove();
    if (!context.popUpBackground.isConnected) {
      context.popUp.appendChild(context.popUpBackground);
    }

    context.popUp.appendChild(context.elements.headerContainer);
    context.popUp.appendChild(context.elements.popUpContainer);
    _setInitialVisibility(context);
  } catch (e) {
    console.error(e);
  }
}

export function prepareStructure(context) {
  try {
    context.cardType = "pop-up";
    context.isStandalonePopUp = false;
    context.verticalStack = context.getRootNode();

    if (!context.verticalStack || !context.verticalStack.host) {
      throw new Error(tGlobal('editor.errors.vertical_stack'));
    }

    context.sectionRow = context.verticalStack.host.parentElement;
    context.sectionRowContainer = context.sectionRow?.parentElement;
    context.popUp = resolveLegacyStackRoot(context.verticalStack);
    if (!context.popUp) {
      throw new Error(tGlobal('editor.errors.vertical_stack'));
    }

    context.popUp.classList.add("bubble-pop-up", "pop-up", "is-popup-closed");
    context.popUp.classList.remove("is-standalone-pop-up", "is-popup-opened", "is-opening", "is-closing");
    context.cardTitle = context.verticalStack.querySelector(".card-header");
    if (!context.editor && !context.config.background_update) {
      context.popUp.style.visibility = "hidden";
      setTimeout(() => {
        // A page loaded straight into edit mode hands the card editMode after
        // this first pass, and the editor has put the shell back for its
        // placeholder by now. Taking it out again left the pop-up missing
        // from edit mode, with nothing left to bring it back.
        if (context.editor || context.detectedEditor) return;
        if (context.verticalStack?.contains(context.popUp) &&
            !context.popUp.classList.contains('is-popup-opened')) {
          context.popUp.style.visibility = '';
          context.verticalStack.removeChild(context.popUp);
        }
      }, 100);
    }

    context.elements = {};
    getBackdrop(context);

    if (context.cardTitle) {
      context.cardTitle.style.display = "none";
    }
    _applyPopupVariables(context);
    registerPopupContext(context);
    window.popUpError = false;
  } catch (e) {
    console.warn(e);

    window.popUpError = true;

    mountPopupOnboarding(context);
  }
}

// Renders (or re-renders in place) the onboarding preview: lit keeps its part
// cache on the container, so repeated calls refresh the text when the active
// language changes instead of freezing the first render forever.
function mountPopupOnboarding(context) {
  if (!context.content) return;
  let errorText = context.content.querySelector?.('.bubble-error-text');
  if (!errorText) {
    errorText = createElement("div", "bubble-error-text");
    context.content.appendChild(errorText);
  }
  render(renderPopupOnboarding(context), errorText);
}

// Show the animated onboarding preview for a brand-new standalone pop-up
// (no hash yet) while it is being created in the editor. Mirrors the legacy
// onboarding that the vertical-stack path renders in its catch block.
export function renderStandaloneOnboarding(context) {
  mountPopupOnboarding(context);
}

export function clearStandaloneOnboarding(context) {
  context.content?.querySelector?.('.bubble-error-text')?.remove();
}

export function prepareStandaloneStructure(context) {
  context.cardType = "pop-up";
  context.isStandalonePopUp = true;
  context._standalonePopUpCardsActive = false;
  context.verticalStack = null;
  // closest() stops at shadow boundaries, so it never reaches the hui-card cell of
  // a pop-up wrapped in a custom stack. Use the shared shadow-aware walk instead.
  context.sectionRow = null;
  context.sectionRowContainer = null;
  delete context._popupHostChainIncomplete;
  resolvePopupHostElements(context);
  context.cardTitle = null;

  const popUpParent = context.shadowRoot ?? context.content;

  if (!context.popUp) {
    context.popUp = createElement("div");
  }

  // Standalone pop-ups still need to match legacy module/custom-style snippets
  // that target `#root` (the old vertical-stack popup shell in v3.1.x).
  // Keeping the same id on the real popup shell preserves those selectors
  // without requiring module authors or users to update existing YAML.
  context.popUp.id = "root";

  // The ha-card shell is not used by standalone popups – the popup lives in
  // context.popUp at the shadow-root level. Detach it so card-mod styles
  // injected into ha-card have zero stacking-context or layout effect.
  if (context.card?.parentNode) {
    context.card.parentNode.removeChild(context.card);
  }

  context.popUp.classList.add("bubble-pop-up", "pop-up", "is-popup-closed", "is-standalone-pop-up");
  context.popUp.classList.remove("is-popup-opened", "is-opening", "is-closing");
  context.elements = {};
  // The shell's stylesheet travels with the shell from day one: the rest of
  // its creation is deferred, but an unstyled shell must never reach a paint
  // (see ensurePopupShellStyles).
  ensurePopupShellStyles(context);
  getBackdrop(context);
  _applyPopupVariables(context);

  if (context.editor || context.detectedEditor || context.config.background_update) {
    // Editor or background_update needs the shell mounted immediately.
    if (!context.popUp.parentNode) {
      popUpParent.appendChild(context.popUp);
    }
    restorePopupHostLayout(context);
  } else {
    // Defer DOM attachment until first open. Reuse the same mechanism
    // (_standalonePopUpParent) that closeStandalonePopup uses for detachment.
    // `openStandalonePopup` will re-attach the shell before starting the animation.
    context._standalonePopUpParent = popUpParent;
    suspendPopupHostLayout(context);
  }
  registerPopupContext(context);
}