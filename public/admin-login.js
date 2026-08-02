'use strict';

const loginForm = document.getElementById('login-form');
const adminKeyInput = document.getElementById('admin-key');
const loginButton = document.getElementById('login-button');
const loginMessage = document.getElementById('login-message');

loginForm.addEventListener('submit', async event => {
    event.preventDefault();
    loginButton.disabled = true;
    loginMessage.textContent = '';

    const apiKey = adminKeyInput.value;
    adminKeyInput.value = '';

    try {
        const response = await fetch('/admin/login', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ apiKey })
        });

        if (!response.ok) {
            const result = await response.json().catch(() => ({}));
            throw new Error(result.error || 'Login failed');
        }

        window.location.replace('/admin');
    } catch (error) {
        loginMessage.textContent = error.message;
        adminKeyInput.focus();
    } finally {
        loginButton.disabled = false;
    }
});
