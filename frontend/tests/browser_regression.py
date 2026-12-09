"""Browser regressions against a running frontend, with isolated API responses.

Install the Python Playwright package and Chromium, start `npm run dev`, then run:
    python -m unittest discover -s frontend/tests -p '*regression.py' -v
FRONTEND_URL and CHROMIUM_PATH can override the default server/browser.
No backend records or browser profiles are persisted.
"""

import json
import os
import shutil
import unittest
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


class BrowserRegressionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.playwright = sync_playwright().start()
        executable = os.environ.get("CHROMIUM_PATH") or shutil.which("chromium")
        cls.browser = cls.playwright.chromium.launch(executable_path=executable)
        cls.base_url = os.environ.get("FRONTEND_URL", "http://localhost:5173")

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()

    def setUp(self):
        self.context = self.browser.new_context()
        self.page = self.context.new_page()
        self.errors = []
        self.auth_requests = []
        self.sync_requests = []
        self.reject_login = False
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))
        self.page.route("**/api/v1/**", self.handle_api)
        self.page.route_web_socket("**/api/v1/ws**", lambda socket: None)

    def tearDown(self):
        self.context.close()
        self.assertEqual(self.errors, [], "Unexpected browser JavaScript error")

    def handle_api(self, route):
        path = urlsplit(route.request.url).path.removeprefix("/api/v1")
        status = 200
        body = {}
        if path in ("/auth/login", "/auth/register"):
            self.auth_requests.append((path, route.request.post_data_json))
            status = 401 if self.reject_login and path == "/auth/login" else 200
            body = {"detail": "Invalid credentials"} if status == 401 else {"access_token": "browser-regression-token"}
        elif path == "/dashboard":
            body = {"score": 100, "score_label": "Protected", "devices": [], "events": [], "recommendations": []}
        elif path == "/dashboard/metrics":
            body = []
        elif path == "/devices/1/live":
            body = {"online": True, "battery_percent": None, "network_type": "unknown", "updated_at": "2026-01-01T00:00:00Z"}
        elif path == "/devices/1/browser-sync":
            self.sync_requests.append(route.request.post_data_json)
        else:
            raise AssertionError(f"Unexpected API request: {route.request.method} {path}")
        route.fulfill(status=status, content_type="application/json", body=json.dumps(body))

    def fill_credentials(self):
        self.page.get_by_label("Email", exact=True).fill("browser-regression@example.com")
        self.page.get_by_label("Password", exact=True).fill("BrowserRegressionPass123!")

    def submit_login(self):
        self.fill_credentials()
        self.page.get_by_role("button", name="Sign in", exact=True).click()
        expect(self.page).to_have_url(self.base_url + "/app")

    def test_login_does_not_require_or_submit_a_name(self):
        self.page.goto(self.base_url + "/login")
        expect(self.page.get_by_label("Name", exact=True)).to_have_count(0)
        self.submit_login()
        self.assertEqual(self.auth_requests, [("/auth/login", {
            "email": "browser-regression@example.com",
            "password": "BrowserRegressionPass123!",
        })])
        self.assertEqual(self.page.evaluate("localStorage.getItem('sentinel_token')"), "browser-regression-token")

    def test_registration_requires_a_valid_name(self):
        self.page.goto(self.base_url + "/register")
        self.fill_credentials()
        for invalid_name in ("", "A", "   "):
            self.page.locator('input[name="full_name"]').fill(invalid_name)
            self.page.get_by_role("button", name="Create account", exact=True).click()
            expect(self.page.get_by_text("Tell us your name")).to_be_visible()
            self.assertEqual(self.auth_requests, [])
        self.page.locator('input[name="full_name"]').fill("Test Guardian")
        self.page.get_by_role("button", name="Create account", exact=True).click()
        expect(self.page).to_have_url(self.base_url + "/app")
        self.assertEqual(self.auth_requests[0][0], "/auth/register")
        self.assertEqual(self.auth_requests[0][1]["full_name"], "Test Guardian")

    def test_switching_modes_clears_hidden_validation_and_server_errors(self):
        self.reject_login = True
        self.page.goto(self.base_url + "/login")
        self.fill_credentials()
        self.page.get_by_role("button", name="Sign in", exact=True).click()
        expect(self.page.get_by_text("Unable to continue. Check your details.")).to_be_visible()
        self.page.get_by_role("link", name="Create an account").click()
        expect(self.page.get_by_text("Unable to continue. Check your details.")).to_have_count(0)
        self.fill_credentials()
        self.page.get_by_role("button", name="Create account", exact=True).click()
        expect(self.page.get_by_text("Tell us your name")).to_be_visible()
        self.page.get_by_role("link", name="Sign in", exact=True).click()
        expect(self.page.get_by_text("Tell us your name")).to_have_count(0)
        self.reject_login = False
        self.submit_login()
        self.assertEqual([path for path, _ in self.auth_requests], ["/auth/login", "/auth/login"])
        self.assertNotIn("full_name", self.auth_requests[-1][1])

    def test_login_retains_password_validation(self):
        self.page.goto(self.base_url + "/login")
        self.fill_credentials()
        self.page.get_by_label("Password", exact=True).fill("short")
        self.page.get_by_role("button", name="Sign in", exact=True).click()
        expect(self.page.get_by_text("Use at least 8 characters")).to_be_visible()
        self.assertEqual(self.auth_requests, [])

    def test_unavailable_battery_does_not_block_browser_sync(self):
        self.context.add_init_script("""
            localStorage.setItem('sentinel_token', 'browser-regression-token');
            localStorage.setItem('sentinel_live_browser_device', '1');
            Object.defineProperty(navigator, 'getBattery', {
                value: () => Promise.reject(new Error('Battery access denied')),
            });
        """)
        with self.page.expect_request("**/devices/1/browser-sync"):
            self.page.goto(self.base_url + "/app/live")
        expect(self.page.get_by_text("Online", exact=True)).to_be_visible()
        self.assertTrue(self.sync_requests)
        self.assertTrue(self.sync_requests[0]["online"])
        self.assertNotIn("battery_percent", self.sync_requests[0])


if __name__ == "__main__":
    unittest.main()
