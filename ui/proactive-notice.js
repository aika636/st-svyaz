const TOAST_DURATION_MS = 9_000;

export function showProactiveToast(name, snippet, open, toaster = globalThis.toastr) {
    const result = toaster.info(`${name}: ${snippet}`, 'Связь', {
        escapeHtml: true, onclick: open, timeOut: TOAST_DURATION_MS,
    });
    const message = result?.[0]?.querySelector('.toast-message');
    if (!message) return;
    const control = document.createElement('button');
    control.type = 'button';
    control.className = 'svz-proactive-open';
    control.setAttribute('data-svz-own', '');
    control.textContent = 'Открыть переписку';
    control.addEventListener('click', () => control.blur());
    message.append(control);
}
