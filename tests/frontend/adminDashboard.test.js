const fs = require('fs');
const path = require('path');

describe('admin browser assets', () => {
    const adminHtml = fs.readFileSync(path.join(__dirname, '../../public/admin.html'), 'utf8');
    const adminScript = fs.readFileSync(path.join(__dirname, '../../public/admin.js'), 'utf8');
    const loginScript = fs.readFileSync(path.join(__dirname, '../../public/admin-login.js'), 'utf8');

    test('renders API values with DOM text APIs instead of innerHTML', () => {
        expect(adminHtml).not.toMatch(/onclick\s*=/i);
        expect(adminScript).not.toContain('innerHTML');
        expect(adminScript).toContain('textContent');
        expect(adminScript).toContain('replaceChildren');
    });

    test('bootstraps CSRF and includes it on the state-changing cache request', () => {
        expect(adminScript).toContain("fetchJSON('/admin/session')");
        expect(adminScript).toContain("'X-CSRF-Token': csrfToken");
        expect(adminScript).toContain("fetchJSON('/admin/logout'");
    });

    test('never persists the submitted admin key in browser storage or URLs', () => {
        expect(loginScript).not.toMatch(/localStorage|sessionStorage|URLSearchParams/);
        expect(loginScript).toContain("fetch('/admin/login'");
        expect(loginScript).toContain("adminKeyInput.value = ''");
    });
});
