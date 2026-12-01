import React, { useEffect, useRef } from 'react';

const h = React.createElement;

function useLightDismiss(ref, dismiss, anchor) {
  const onDismiss = useRef(dismiss);
  onDismiss.current = dismiss;
  useEffect(() => {
    const doc = ref.current?.ownerDocument;
    if (!doc) return;
    const outside = event => {
      if (ref.current?.contains(event.target) || anchor?.contains(event.target)) return;
      onDismiss.current(false);
    };
    const keydown = event => {
      if (event.key !== 'Escape' || event.defaultPrevented || onDismiss.current(true) === false) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    doc.addEventListener('pointerdown', outside, true);
    doc.addEventListener('click', outside, true);
    doc.addEventListener('keydown', keydown);
    return () => {
      doc.removeEventListener('pointerdown', outside, true);
      doc.removeEventListener('click', outside, true);
      doc.removeEventListener('keydown', keydown);
    };
  }, [ref, anchor]);
}

export function DisclosurePopover({ trigger, summary, className = '', name, onClose, children }) {
  const ref = useRef(null);
  useLightDismiss(ref, restoreFocus => {
    if (!ref.current?.open) return false;
    ref.current.open = false;
    if (restoreFocus) ref.current.firstElementChild?.focus();
  });
  return h('details', { ref, name, className: `cp-menu ${className}`,
    onToggle: event => { if (!event.currentTarget.open) onClose?.(); } },
    h('summary', summary, trigger), children);
}

export function AnchoredPopover({ anchor, label, onClose, children }) {
  const ref = useRef(null);
  useLightDismiss(ref, restoreFocus => {
    onClose();
    if (restoreFocus && anchor.isConnected) anchor.focus();
  }, anchor);
  useEffect(() => {
    const popup = ref.current;
    const root = popup?.offsetParent ?? popup?.closest('.cp-root');
    const view = anchor.ownerDocument.defaultView;
    if (!root || !anchor.isConnected || !view) return;
    const place = () => {
      const bounds = root.getBoundingClientRect();
      const target = anchor.getBoundingClientRect();
      const { width, height } = popup.getBoundingClientRect();
      const start = target.left - bounds.left - 5;
      const rightAligned = target.right - bounds.left - width;
      const left = Math.max(8, Math.min(start + width <= bounds.width - 8 ? start : rightAligned, bounds.width - width - 8));
      const below = target.bottom - bounds.top + 5;
      const above = target.top - bounds.top - height - 5;
      const top = Math.max(8, Math.min(below + height <= bounds.height - 8 ? below : above, bounds.height - height - 8));
      popup.style.left = `${left}px`;
      popup.style.top = `${top}px`;
      popup.style.visibility = 'visible';
    };
    const scroll = anchor.closest('.cp-list-scroll');
    const close = () => onClose();
    place();
    popup.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
    scroll?.addEventListener('scroll', close);
    view.addEventListener('resize', place);
    return () => {
      scroll?.removeEventListener('scroll', close);
      view.removeEventListener('resize', place);
    };
  }, [anchor, onClose]);
  return h('div', { ref, role: 'group', 'aria-label': label, className: 'cp-popover cp-project-popover' }, children);
}
