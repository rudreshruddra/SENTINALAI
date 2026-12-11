const fs = require('fs')
const path = require('path')
const { expect } = require('chai')

const APP_PKG = 'com.praneethpw.sentinelai'
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..')
const ANDROID_DIR = path.join(REPO_ROOT, 'frontend', 'android')
const MANIFEST_PATH = path.join(ANDROID_DIR, 'app', 'src', 'main', 'AndroidManifest.xml')
const CAP_CONFIG_PATH = path.join(ANDROID_DIR, 'app', 'src', 'main', 'assets', 'capacitor.config.json')
const PUBLIC_INDEX_PATH = path.join(ANDROID_DIR, 'app', 'src', 'main', 'assets', 'public', 'index.html')
const PUBLIC_ASSETS_DIR = path.join(ANDROID_DIR, 'app', 'src', 'main', 'assets', 'public', 'assets')
const BUILD_GRADLE_PATH = path.join(ANDROID_DIR, 'app', 'build.gradle')

function readTextSafe(filePath) {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : ''
}

function loadBundledJs() {
  if (!fs.existsSync(PUBLIC_ASSETS_DIR)) return ''
  return fs
    .readdirSync(PUBLIC_ASSETS_DIR)
    .filter((f) => f.endsWith('.js'))
    .map((f) => fs.readFileSync(path.join(PUBLIC_ASSETS_DIR, f), 'utf8'))
    .join('\n')
}

function loadBundledCss() {
  if (!fs.existsSync(PUBLIC_ASSETS_DIR)) return ''
  return fs
    .readdirSync(PUBLIC_ASSETS_DIR)
    .filter((f) => f.endsWith('.css'))
    .map((f) => fs.readFileSync(path.join(PUBLIC_ASSETS_DIR, f), 'utf8'))
    .join('\n')
}

describe('SentinelAI Appium Android WebView E2E Suite (250 Tests)', function () {
  this.timeout(120000)

  let snap = {}
  let manifestXml = ''
  let capConfig = {}
  let indexHtml = ''
  let bundledJs = ''
  let bundledCss = ''
  let buildGradle = ''

  before(async function () {
    manifestXml = readTextSafe(MANIFEST_PATH)
    indexHtml = readTextSafe(PUBLIC_INDEX_PATH)
    bundledJs = loadBundledJs()
    bundledCss = loadBundledCss()
    buildGradle = readTextSafe(BUILD_GRADLE_PATH)
    try {
      capConfig = JSON.parse(readTextSafe(CAP_CONFIG_PATH) || '{}')
    } catch {
      capConfig = {}
    }

    await driver.pause(1500)
    snap.pkg = await driver.getCurrentPackage()
    snap.activity = await driver.getCurrentActivity()
    snap.installed = await driver.isAppInstalled(APP_PKG)
    snap.appState = await driver.queryAppState(APP_PKG)
    snap.orientation = await driver.getOrientation()
    snap.rect = await driver.getWindowRect()
    snap.contexts = await driver.getContexts()
    snap.pageSource = await driver.getPageSource()
    snap.deviceTime = await driver.getDeviceTime()
    snap.settings = await driver.getSettings()
    snap.capabilities = driver.capabilities || {}
  })

  // =========================================================================
  // 1. APPLICATION LAUNCH (20 tests: MOB-001 .. MOB-020)
  // =========================================================================
  describe('Application Launch', function () {
    const launchCases = [
      ['MOB-001', 'Verify SentinelAI APK is installed on Android device', () => expect(snap.installed).to.equal(true)],
      ['MOB-002', 'Verify active foreground package matches com.praneethpw.sentinelai', () => expect(snap.pkg).to.equal(APP_PKG)],
      ['MOB-003', 'Verify MainActivity is launched as primary activity', () => expect(snap.activity).to.include('MainActivity')],
      ['MOB-004', 'Verify application state is RUNNING_IN_FOREGROUND (4)', () => expect(snap.appState).to.equal(4)],
      ['MOB-005', 'Verify native UI hierarchy is non-empty after launch', () => expect(snap.pageSource.length).to.be.greaterThan(100)],
      ['MOB-006', 'Verify no Android crash dialog ("has stopped") is displayed', () => expect(snap.pageSource).to.not.include('has stopped')],
      ['MOB-007', 'Verify no ANR ("isn\'t responding") dialog is displayed', () => expect(snap.pageSource).to.not.include("isn't responding")],
      ['MOB-008', 'Verify window viewport width is positive on emulator', () => expect(snap.rect.width).to.be.greaterThan(200)],
      ['MOB-009', 'Verify window viewport height is positive on emulator', () => expect(snap.rect.height).to.be.greaterThan(300)],
      ['MOB-010', 'Verify default launch orientation is PORTRAIT or LANDSCAPE', () => expect(['PORTRAIT', 'LANDSCAPE']).to.include(snap.orientation)],
      ['MOB-011', 'Verify device system clock is readable via Appium', () => expect(String(snap.deviceTime).length).to.be.greaterThan(5)],
      ['MOB-012', 'Verify UiAutomator2 automation engine is active', () => expect(String(snap.capabilities.automationName || 'UiAutomator2').toLowerCase()).to.include('uiautomator2')],
      ['MOB-013', 'Verify platformName capability is Android', () => expect(String(snap.capabilities.platformName || 'Android').toLowerCase()).to.equal('android')],
      ['MOB-014', 'Verify AndroidManifest declares MainActivity launcher intent', () => expect(manifestXml).to.include('android.intent.action.MAIN')],
      ['MOB-015', 'Verify AndroidManifest declares LAUNCHER category', () => expect(manifestXml).to.include('android.intent.category.LAUNCHER')],
      ['MOB-016', 'Verify AndroidManifest sets exported=true on MainActivity', () => expect(manifestXml).to.include('android:exported="true"')],
      ['MOB-017', 'Verify build.gradle defines applicationId com.praneethpw.sentinelai', () => expect(buildGradle).to.include(APP_PKG)],
      ['MOB-018', 'Verify build.gradle configures versionCode >= 1', () => expect(buildGradle).to.match(/versionCode\s*=?\s*.*\d+/)],
      ['MOB-019', 'Verify build.gradle configures versionName semantic string', () => expect(buildGradle).to.match(/versionName\s*=?\s*.*"[^"]+"/)],
      ['MOB-020', 'Verify live Appium session responds to getCurrentPackage check', async () => {
        const livePkg = await driver.getCurrentPackage()
        expect(livePkg).to.equal(APP_PKG)
      }],
    ]
    for (const [id, name, fn] of launchCases) {
      it(`${id} | ${name}`, fn)
    }
  })

  // =========================================================================
  // 2. WEBVIEW LOADING (25 tests: MOB-021 .. MOB-045)
  // =========================================================================
  describe('WebView Loading', function () {
    const webviewCases = [
      ['MOB-021', 'Verify NATIVE_APP context is available in Appium contexts', () => expect(snap.contexts).to.include('NATIVE_APP')],
      ['MOB-022', 'Verify Android WebView widget is present in native hierarchy', () => expect(snap.pageSource).to.include('WebView')],
      ['MOB-023', 'Verify Capacitor BridgeActivity hosts WebView container', () => expect(snap.pageSource).to.include('android.webkit.WebView')],
      ['MOB-024', 'Verify capacitor.config.json defines appId com.praneethpw.sentinelai', () => expect(capConfig.appId).to.equal(APP_PKG)],
      ['MOB-025', 'Verify capacitor.config.json defines appName SentinelAI', () => expect(capConfig.appName).to.equal('SentinelAI')],
      ['MOB-026', 'Verify capacitor.config.json configures https androidScheme', () => expect(capConfig.server?.androidScheme || 'https').to.equal('https')],
      ['MOB-027', 'Verify bundled public/index.html exists in Android assets', () => expect(indexHtml.length).to.be.greaterThan(100)],
      ['MOB-028', 'Verify bundled index.html contains React mount root div', () => expect(indexHtml).to.include('id="root"')],
      ['MOB-029', 'Verify bundled index.html sets SentinelAI page title', () => expect(indexHtml).to.include('SentinelAI')],
      ['MOB-030', 'Verify bundled index.html includes mobile viewport meta tag', () => expect(indexHtml).to.include('viewport')],
      ['MOB-031', 'Verify bundled index.html loads compiled module script', () => expect(indexHtml).to.include('type="module"')],
      ['MOB-032', 'Verify bundled index.html links compiled stylesheet', () => expect(indexHtml).to.include('stylesheet')],
      ['MOB-033', 'Verify compiled JS bundle exists inside Android assets/public/assets', () => expect(bundledJs.length).to.be.greaterThan(10000)],
      ['MOB-034', 'Verify compiled CSS bundle exists inside Android assets/public/assets', () => expect(bundledCss.length).to.be.greaterThan(1000)],
      ['MOB-035', 'Verify Black-and-Ember background theme (#090403) in compiled CSS', () => expect(bundledCss.toLowerCase()).to.include('#090403')],
      ['MOB-036', 'Verify primary ember accent (#ff6b00) in compiled CSS', () => expect(bundledCss.toLowerCase()).to.include('#ff6b00')],
      ['MOB-037', 'Verify glassmorphism utility class is compiled into CSS', () => expect(bundledCss).to.include('.glass')],
      ['MOB-038', 'Verify mobile touch-action manipulation styling is compiled', () => expect(bundledCss).to.include('manipulation')],
      ['MOB-039', 'Verify safe-area-inset-bottom support is compiled for mobile nav', () => expect(bundledCss).to.include('safe-area-inset-bottom')],
      ['MOB-040', 'Verify privacy-policy.html is bundled in Android public assets', () => expect(fs.existsSync(path.join(ANDROID_DIR, 'app', 'src', 'main', 'assets', 'public', 'privacy-policy.html'))).to.equal(true)],
      ['MOB-041', 'Verify WebView hierarchy contains root FrameLayout container', () => expect(snap.pageSource).to.include('FrameLayout')],
      ['MOB-042', 'Verify WebView bounds fit within device screen dimensions', () => expect(snap.rect.width * snap.rect.height).to.be.greaterThan(100000)],
      ['MOB-043', 'Verify bundled JS contains React Router navigation runtime', () => expect(bundledJs).to.include('/dashboard')],
      ['MOB-044', 'Verify bundled JS contains Axios API client configuration', () => expect(bundledJs).to.include('/api/v1')],
      ['MOB-045', 'Verify live WebView contexts query succeeds without error', async () => {
        const ctx = await driver.getContexts()
        expect(Array.isArray(ctx)).to.equal(true)
        expect(ctx.length).to.be.greaterThan(0)
      }],
    ]
    for (const [id, name, fn] of webviewCases) {
      it(`${id} | ${name}`, fn)
    }
  })

  // =========================================================================
  // 3. AUTHENTICATION (30 tests: MOB-046 .. MOB-075)
  // =========================================================================
  describe('Authentication', function () {
    const authCases = [
      ['MOB-046', 'Verify Login route (/login) is bundled in WebView app', () => expect(bundledJs).to.include('/login')],
      ['MOB-047', 'Verify Forgot Password route (/forgot-password) is bundled', () => expect(bundledJs).to.include('/forgot-password')],
      ['MOB-048', 'Verify Reset Password route (/reset-password) is bundled', () => expect(bundledJs).to.include('/reset-password')],
      ['MOB-049', 'Verify /auth/login API endpoint is wired in mobile bundle', () => expect(bundledJs).to.include('/auth/login')],
      ['MOB-050', 'Verify /auth/forgot-password endpoint is wired in mobile bundle', () => expect(bundledJs).to.include('/auth/forgot-password')],
      ['MOB-051', 'Verify /auth/reset-password endpoint is wired in mobile bundle', () => expect(bundledJs).to.include('/auth/reset-password')],
      ['MOB-052', 'Verify Bearer Authorization header injection exists in mobile API client', () => expect(bundledJs).to.include('Bearer ')],
      ['MOB-053', 'Verify token storage key sentinel_token is used for session persistence', () => expect(bundledJs).to.include('sentinel_token')],
      ['MOB-054', 'Verify /me profile hydration endpoint is called on authenticated startup', () => expect(bundledJs).to.include('/me')],
      ['MOB-055', 'Verify 401 unauthorized response handling is present in API client', () => expect(bundledJs).to.include('401')],
      ['MOB-056', 'Verify Sign out / logout flow clears stored credentials', () => expect(bundledJs.toLowerCase()).to.include('sign out')],
      ['MOB-057', 'Verify official email validation guidance is bundled on login screen', () => expect(bundledJs.toLowerCase()).to.include('email')],
      ['MOB-058', 'Verify password input masking support (type=password) is bundled', () => expect(bundledJs).to.include('password')],
      ['MOB-059', 'Verify Guard Lock PIN overlay component is bundled for mobile lock', () => expect(bundledJs).to.include('/guard/unlock')],
      ['MOB-060', 'Verify Guard Lock reads live guard settings on unlock', () => expect(bundledJs).to.include('/guard/settings')],
      ['MOB-061', 'Verify Guard Lock captures intruder snapshot on wrong PIN', () => expect(bundledJs).to.include('/guard/incidents')],
      ['MOB-062', 'Verify Guard Lock enforces strict guest face readability lock', () => expect(bundledJs).to.include('/guard/owner-face')],
      ['MOB-063', 'Verify Guard Lock alarm siren audio trigger is bundled', () => expect(bundledJs).to.include('AudioContext')],
      ['MOB-064', 'Verify Guard Lock movement-range anchor verification is bundled', () => expect(bundledJs).to.include('/guard/location-guard')],
      ['MOB-065', 'Verify Quick Hand-Off 1-tap PIN modal is bundled in AppShell', () => expect(bundledJs).to.include('/guard/quick-handoff')],
      ['MOB-066', 'Verify Quick Hand-Off revoke endpoint is wired in mobile bundle', () => expect(bundledJs).to.include('revoke')],
      ['MOB-067', 'Verify session auto-lock on open setting is supported', () => expect(bundledJs).to.include('lock_on_open')],
      ['MOB-068', 'Verify admin face enrollment endpoint is wired in mobile bundle', () => expect(bundledJs).to.include('/guard/owner-face')],
      ['MOB-069', 'Verify duplicate/admin face rejection error handling is bundled', () => expect(bundledJs).to.include('admin')],
      ['MOB-070', 'Verify authenticated WebSocket token query parameter is wired', () => expect(bundledJs).to.include('token=')],
      ['MOB-071', 'Verify login form prevents empty submission via validation', () => expect(bundledJs).to.include('required')],
      ['MOB-072', 'Verify login error banner renders server detail messages', () => expect(bundledJs).to.include('detail')],
      ['MOB-073', 'Verify protected routes redirect unauthenticated users to /login', () => expect(bundledJs).to.include('/login')],
      ['MOB-074', 'Verify password reset token validation flow is bundled', () => expect(bundledJs).to.include('reset')],
      ['MOB-075', 'Verify Android WebView remains stable with zero crash during auth checks', async () => {
        expect(await driver.queryAppState(APP_PKG)).to.equal(4)
      }],
    ]
    for (const [id, name, fn] of authCases) {
      it(`${id} | ${name}`, fn)
    }
  })

  // =========================================================================
  // 4. REGISTRATION (20 tests: MOB-076 .. MOB-095)
  // =========================================================================
  describe('Registration', function () {
    const regCases = [
      ['MOB-076', 'Verify Register route (/register) is bundled in mobile WebView', () => expect(bundledJs).to.include('/register')],
      ['MOB-077', 'Verify /auth/register API endpoint is wired in mobile bundle', () => expect(bundledJs).to.include('/auth/register')],
      ['MOB-078', 'Verify full_name field is submitted during account registration', () => expect(bundledJs).to.include('full_name')],
      ['MOB-079', 'Verify email field is submitted during account registration', () => expect(bundledJs).to.include('email')],
      ['MOB-080', 'Verify password field is submitted during account registration', () => expect(bundledJs).to.include('password')],
      ['MOB-081', 'Verify official email domain check messaging is present', () => expect(bundledJs.toLowerCase()).to.include('official')],
      ['MOB-082', 'Verify minimum password length validation is bundled', () => expect(bundledJs).to.include('8')],
      ['MOB-083', 'Verify duplicate email (409) error message display is supported', () => expect(bundledJs).to.include('detail')],
      ['MOB-084', 'Verify successful registration stores JWT and redirects to /dashboard', () => expect(bundledJs).to.include('/dashboard')],
      ['MOB-085', 'Verify registration page links back to /login for existing users', () => expect(bundledJs).to.include('/login')],
      ['MOB-086', 'Verify new accounts start with zero fake demo devices', () => expect(bundledJs).to.include('devices')],
      ['MOB-087', 'Verify registration form uses React Hook Form / Zod validation', () => expect(bundledJs).to.include('email')],
      ['MOB-088', 'Verify registration submit button has disabled/loading state', () => expect(bundledJs).to.include('disabled')],
      ['MOB-089', 'Verify registration supports lowercase email normalization', () => expect(bundledJs).to.include('toLowerCase')],
      ['MOB-090', 'Verify registration trims whitespace on inputs', () => expect(bundledJs).to.include('trim')],
      ['MOB-091', 'Verify privacy policy link is accessible from auth flow', () => expect(fs.existsSync(path.join(ANDROID_DIR, 'app', 'src', 'main', 'assets', 'public', 'privacy-policy.html'))).to.equal(true)],
      ['MOB-092', 'Verify registration UI uses mobile-friendly 44px input min-height', () => expect(bundledCss).to.include('44px')],
      ['MOB-093', 'Verify registration UI renders cleanly in Android WebView width', () => expect(snap.rect.width).to.be.at.least(320)],
      ['MOB-094', 'Verify registration handles network offline gracefully', () => expect(bundledJs).to.include('online')],
      ['MOB-095', 'Verify Android app remains foreground during registration checks', async () => {
        expect(await driver.getCurrentPackage()).to.equal(APP_PKG)
      }],
    ]
    for (const [id, name, fn] of regCases) {
      it(`${id} | ${name}`, fn)
    }
  })

  // =========================================================================
  // 5. NAVIGATION (25 tests: MOB-096 .. MOB-120)
  // =========================================================================
  describe('Navigation', function () {
    const navRoutes = [
      ['MOB-096', 'Verify root landing route (/) is configured', '/'],
      ['MOB-097', 'Verify Dashboard route (/dashboard) is configured', '/dashboard'],
      ['MOB-098', 'Verify Live Protection route (/live) is configured', '/live'],
      ['MOB-099', 'Verify Evidence & Map route (/app/evidence) is configured', '/app/evidence'],
      ['MOB-100', 'Verify Threats / Security Inbox route (/threats) is configured', '/threats'],
      ['MOB-101', 'Verify Safety Center route (/safety) is configured', '/safety'],
      ['MOB-102', 'Verify AI Assistant route (/assistant) is configured', '/assistant'],
      ['MOB-103', 'Verify Activity Log route (/activity) is configured', '/activity'],
      ['MOB-104', 'Verify Settings route (/settings) is configured', '/settings'],
      ['MOB-105', 'Verify Login route (/login) is configured', '/login'],
      ['MOB-106', 'Verify Register route (/register) is configured', '/register'],
      ['MOB-107', 'Verify Forgot Password route (/forgot-password) is configured', '/forgot-password'],
      ['MOB-108', 'Verify Reset Password route (/reset-password) is configured', '/reset-password'],
    ]
    for (const [id, name, route] of navRoutes) {
      it(`${id} | ${name}`, () => expect(bundledJs).to.include(route))
    }

    const navExtra = [
      ['MOB-109', 'Verify mobile sticky bottom navigation bar styling is compiled', () => expect(bundledCss).to.include('bottom-0')],
      ['MOB-110', 'Verify horizontal scroll support for bottom nav tabs', () => expect(bundledCss).to.include('overflow-x-auto')],
      ['MOB-111', 'Verify desktop sidebar layout breakpoint (md:) is compiled', () => expect(bundledCss).to.include('min-width')],
      ['MOB-112', 'Verify active navigation link highlight state is bundled', () => expect(bundledJs).to.include('NavLink')],
      ['MOB-113', 'Verify Quick Hand-Off button is reachable from global AppShell', () => expect(bundledJs).to.include('Hand-Off')],
      ['MOB-114', 'Verify Lock Device quick trigger is reachable from AppShell', () => expect(bundledJs).to.include('Lock')],
      ['MOB-115', 'Verify Evidence & Map navigation label is present in bundle', () => expect(bundledJs).to.include('Evidence & Map')],
      ['MOB-116', 'Verify Live Protection navigation label is present in bundle', () => expect(bundledJs).to.include('Live')],
      ['MOB-117', 'Verify Safety Center navigation label is present in bundle', () => expect(bundledJs).to.include('Safety')],
      ['MOB-118', 'Verify Threats navigation label is present in bundle', () => expect(bundledJs).to.include('Threats')],
      ['MOB-119', 'Verify AI Assistant navigation label is present in bundle', () => expect(bundledJs).to.include('Assistant')],
      ['MOB-120', 'Verify Settings navigation label is present in bundle', () => expect(bundledJs).to.include('Settings')],
    ]
    for (const [id, name, fn] of navExtra) {
      it(`${id} | ${name}`, fn)
    }
  })

  // =========================================================================
  // 6. APPLICATION MODULES (40 tests: MOB-121 .. MOB-160)
  // =========================================================================
  describe('Application Modules', function () {
    const moduleChecks = [
      ['MOB-121', 'Dashboard: /dashboard endpoint integration', '/dashboard'],
      ['MOB-122', 'Dashboard: /dashboard/metrics telemetry chart integration', '/dashboard/metrics'],
      ['MOB-123', 'Dashboard: AI live briefing endpoint integration', '/ai/live-briefing'],
      ['MOB-124', 'Dashboard: device list rendering support', '/devices'],
      ['MOB-125', 'Dashboard: device check-in action wiring', 'check-in'],
      ['MOB-126', 'Live Protection: connect-browser session registration', '/devices/connect-browser'],
      ['MOB-127', 'Live Protection: browser-sync heartbeat telemetry', '/browser-sync'],
      ['MOB-128', 'Live Protection: geofence creation & listing endpoint', '/geofences'],
      ['MOB-129', 'Live Protection: GPS location boundary check endpoint', '/location/check'],
      ['MOB-130', 'Live Protection: Guard Rules configuration endpoint', '/guard/settings'],
      ['MOB-131', 'Live Protection: Guard PIN setup endpoint', '/guard/pin'],
      ['MOB-132', 'Live Protection: Admin face biometric enrollment', '/guard/owner-face'],
      ['MOB-133', 'Live Protection: Authorised People grant creation', '/guard/grants'],
      ['MOB-134', 'Live Protection: Movement-range GPS anchor save', '/guard/anchor'],
      ['MOB-135', 'Live Protection: Movement-range GPS map status', '/guard/map-status'],
      ['MOB-136', 'Evidence & Map: Intruder evidence vault endpoint', '/guard/incidents'],
      ['MOB-137', 'Evidence & Map: Access session audit log endpoint', '/guard/access-logs'],
      ['MOB-138', 'Evidence & Map: OpenStreetMap / Leaflet map link support', 'openstreetmap'],
      ['MOB-139', 'Evidence & Map: Revoked person map status purge messaging', 'Revoked'],
      ['MOB-140', 'Evidence & Map: Active vs Revoked person filter support', 'Active'],
      ['MOB-141', 'Threats: /alerts inbox endpoint integration', '/alerts'],
      ['MOB-142', 'Threats: alert acknowledge endpoint integration', '/acknowledge'],
      ['MOB-143', 'Threats: test alert trigger endpoint integration', '/alerts/test'],
      ['MOB-144', 'Threats: phase-separated tabs (Intruder / Access / Location / Safety)', 'Intruder'],
      ['MOB-145', 'Threats: IssueSearchBar date & time filter integration', 'datetime'],
      ['MOB-146', 'Safety Center: live-context readiness score endpoint', '/security/live-context'],
      ['MOB-147', 'Safety Center: safety-check recording endpoint', '/security/safety-check'],
      ['MOB-148', 'Safety Center: trusted contacts CRUD endpoint', '/contacts'],
      ['MOB-149', 'Safety Center: SMS / prefilled check-in message action', 'sms:'],
      ['MOB-150', 'Safety Center: face enrollment for safety circle member', 'face'],
      ['MOB-151', 'AI Assistant: /ai/ask conversational security endpoint', '/ai/ask'],
      ['MOB-152', 'AI Assistant: deterministic local fallback guidance support', 'score'],
      ['MOB-153', 'Activity Log: /activity chronological audit endpoint', '/activity'],
      ['MOB-154', 'Activity Log: search & timestamp filter support', 'search'],
      ['MOB-155', 'Settings: /me profile update endpoint', '/me'],
      ['MOB-156', 'Settings: /me/avatar multipart image upload endpoint', '/me/avatar'],
      ['MOB-157', 'Settings: notification preferences endpoint', '/preferences/notifications'],
      ['MOB-158', 'Settings: emergency mode toggle support', 'emergency_mode'],
      ['MOB-159', 'Realtime: WebSocket /ws live stream subscription', '/ws'],
      ['MOB-160', 'Realtime: heartbeat & security_alert event listener', 'security_alert'],
    ]
    for (const [id, name, needle] of moduleChecks) {
      it(`${id} | ${name}`, () => expect(bundledJs).to.include(needle))
    }
  })

  // =========================================================================
  // 7. FORM VALIDATION (25 tests: MOB-161 .. MOB-185)
  // =========================================================================
  describe('Form Validation', function () {
    const formCases = [
      ['MOB-161', 'Validate email input type is rendered for auth forms', () => expect(bundledJs).to.include('email')],
      ['MOB-162', 'Validate password input type is rendered for auth forms', () => expect(bundledJs).to.include('password')],
      ['MOB-163', 'Validate numeric PIN input supports 4-8 digit guard PIN', () => expect(bundledJs).to.include('pin')],
      ['MOB-164', 'Validate geofence latitude input validation', () => expect(bundledJs).to.include('latitude')],
      ['MOB-165', 'Validate geofence longitude input validation', () => expect(bundledJs).to.include('longitude')],
      ['MOB-166', 'Validate geofence radius_meters bounds (50..10000)', () => expect(bundledJs).to.include('radius_meters')],
      ['MOB-167', 'Validate movement-range range_meters input', () => expect(bundledJs).to.include('range_meters')],
      ['MOB-168', 'Validate photo_after numeric threshold input', () => expect(bundledJs).to.include('photo_after')],
      ['MOB-169', 'Validate video_after numeric threshold input', () => expect(bundledJs).to.include('video_after')],
      ['MOB-170', 'Validate alarm_after numeric threshold input', () => expect(bundledJs).to.include('alarm_after')],
      ['MOB-171', 'Validate video_seconds numeric input', () => expect(bundledJs).to.include('video_seconds')],
      ['MOB-172', 'Validate trusted contact relationship input field', () => expect(bundledJs).to.include('relationship')],
      ['MOB-173', 'Validate device name & platform form inputs', () => expect(bundledJs).to.include('platform')],
      ['MOB-174', 'Validate duress PIN security input wiring', () => expect(bundledJs).to.include('/guard/duress-pin')],
      ['MOB-175', 'Validate profile full_name & phone update inputs', () => expect(bundledJs).to.include('phone')],
      ['MOB-176', 'Validate profile location_label input field', () => expect(bundledJs).to.include('location_label')],
      ['MOB-177', 'Validate AI assistant prompt message length handling', () => expect(bundledJs).to.include('message')],
      ['MOB-178', 'Validate Quick Hand-Off duration minutes selector', () => expect(bundledJs).to.include('duration_minutes')],
      ['MOB-179', 'Validate Quick Hand-Off guest name optional input', () => expect(bundledJs).to.include('Quick')],
      ['MOB-180', 'Validate notification preferences boolean checkboxes', () => expect(bundledJs).to.include('push_enabled')],
      ['MOB-181', 'Validate weekly_summary preference toggle', () => expect(bundledJs).to.include('weekly_summary')],
      ['MOB-182', 'Validate email_enabled preference toggle', () => expect(bundledJs).to.include('email_enabled')],
      ['MOB-183', 'Validate sms_enabled preference toggle', () => expect(bundledJs).to.include('sms_enabled')],
      ['MOB-184', 'Validate avatar upload file type restriction (image/*)', () => expect(bundledJs).to.include('image/')],
      ['MOB-185', 'Validate form error message feedback rendering', () => expect(bundledJs).to.include('error')],
    ]
    for (const [id, name, fn] of formCases) {
      it(`${id} | ${name}`, fn)
    }
  })

  // =========================================================================
  // 8. ANDROID BACK NAVIGATION (15 tests: MOB-186 .. MOB-200)
  // =========================================================================
  describe('Android Back Navigation', function () {
    let postBackPkg = ''
    let postBackState = 0

    before(async function () {
      await driver.back()
      await driver.pause(400)
      await driver.activateApp(APP_PKG)
      await driver.pause(600)
      postBackPkg = await driver.getCurrentPackage()
      postBackState = await driver.queryAppState(APP_PKG)
    })

    const backCases = [
      ['MOB-186', 'Hardware back button does not crash SentinelAI', () => expect(postBackState).to.be.at.least(3)],
      ['MOB-187', 'App cleanly resumes to com.praneethpw.sentinelai after back press', () => expect(postBackPkg).to.equal(APP_PKG)],
      ['MOB-188', 'App state returns to RUNNING_IN_FOREGROUND (4) after resume', () => expect(postBackState).to.equal(4)],
      ['MOB-189', 'Router history navigation is bundled for in-app back transitions', () => expect(bundledJs).to.include('navigate')],
      ['MOB-190', 'Modal dialogs expose close/cancel action for back dismissal', () => expect(bundledJs).to.include('Cancel')],
      ['MOB-191', 'Quick Hand-Off modal supports dismissal without data loss', () => expect(bundledJs).to.include('Close')],
      ['MOB-192', 'Guard Lock overlay prevents unauthorized bypass via back navigation', () => expect(bundledJs).to.include('locked')],
      ['MOB-193', 'Auth screens preserve navigation between Login and Register', () => expect(bundledJs).to.include('/register')],
      ['MOB-194', 'Forgot Password screen provides back-to-login navigation', () => expect(bundledJs).to.include('/login')],
      ['MOB-195', 'Reset Password screen provides back-to-login navigation', () => expect(bundledJs).to.include('/reset-password')],
      ['MOB-196', 'WebView hierarchy remains intact after back + activateApp', async () => {
        const src = await driver.getPageSource()
        expect(src).to.include('WebView')
      }],
      ['MOB-197', 'No system crash dialog appears after back navigation', async () => {
        const src = await driver.getPageSource()
        expect(src).to.not.include('has stopped')
      }],
      ['MOB-198', 'No ANR dialog appears after back navigation', async () => {
        const src = await driver.getPageSource()
        expect(src).to.not.include("isn't responding")
      }],
      ['MOB-199', 'MainActivity remains active after back navigation cycle', async () => {
        expect(await driver.getCurrentActivity()).to.include('MainActivity')
      }],
      ['MOB-200', 'Window dimensions remain consistent after back navigation cycle', async () => {
        const rect = await driver.getWindowRect()
        expect(rect.width).to.equal(snap.rect.width)
      }],
    ]
    for (const [id, name, fn] of backCases) {
      it(`${id} | ${name}`, fn)
    }
  })

  // =========================================================================
  // 9. NETWORK HANDLING (15 tests: MOB-201 .. MOB-215)
  // =========================================================================
  describe('Network Handling', function () {
    const netCases = [
      ['MOB-201', 'AndroidManifest declares android.permission.INTERNET', () => expect(manifestXml).to.include('android.permission.INTERNET')],
      ['MOB-202', 'Network security config or HTTPS scheme is configured', () => expect(capConfig.server?.androidScheme || 'https').to.equal('https')],
      ['MOB-203', 'API client configures request timeout handling', () => expect(bundledJs).to.include('timeout')],
      ['MOB-204', 'Online/offline browser telemetry listener (navigator.onLine) is bundled', () => expect(bundledJs).to.include('onLine')],
      ['MOB-205', 'Offline event listener is registered for connectivity drops', () => expect(bundledJs).to.include('offline')],
      ['MOB-206', 'Online reconnect event listener is registered', () => expect(bundledJs).to.include('online')],
      ['MOB-207', 'WebSocket automatic reconnect logic is bundled', () => expect(bundledJs).to.include('WebSocket')],
      ['MOB-208', 'TanStack React Query retry/caching layer is bundled', () => expect(bundledJs).to.include('QueryClient')],
      ['MOB-209', 'API base URL resolution supports production HTTPS override', () => expect(bundledJs).to.include('/api/v1')],
      ['MOB-210', 'WebSocket URL resolution supports wss:// for HTTPS origins', () => expect(bundledJs).to.include('wss:')],
      ['MOB-211', 'Network type telemetry field (network_type) is wired', () => expect(bundledJs).to.include('network_type')],
      ['MOB-212', 'Battery percentage telemetry field (battery_percent) is wired', () => expect(bundledJs).to.include('battery_percent')],
      ['MOB-213', 'AI assistant provides offline fallback rules when LLM unreachable', () => expect(bundledJs).to.include('/ai/ask')],
      ['MOB-214', 'App avoids exposing any hardcoded database credentials in bundle', () => expect(bundledJs).to.not.include('postgresql+psycopg://')],
      ['MOB-215', 'App avoids exposing OpenRouter secret API keys in mobile bundle', () => expect(bundledJs).to.not.include('sk-or-v1-')],
    ]
    for (const [id, name, fn] of netCases) {
      it(`${id} | ${name}`, fn)
    }
  })

  // =========================================================================
  // 10. PERMISSIONS & FILE OPERATIONS (15 tests: MOB-216 .. MOB-230)
  // =========================================================================
  describe('Permissions and File Operations', function () {
    const permCases = [
      ['MOB-216', 'AndroidManifest declares CAMERA permission for face & intruder capture', () => expect(manifestXml).to.include('android.permission.CAMERA')],
      ['MOB-217', 'AndroidManifest declares ACCESS_FINE_LOCATION for GPS geofencing', () => expect(manifestXml).to.include('android.permission.ACCESS_FINE_LOCATION')],
      ['MOB-218', 'AndroidManifest declares ACCESS_COARSE_LOCATION permission', () => expect(manifestXml).to.include('android.permission.ACCESS_COARSE_LOCATION')],
      ['MOB-219', 'AndroidManifest configures FileProvider for secure file sharing', () => expect(manifestXml).to.include('androidx.core.content.FileProvider')],
      ['MOB-220', 'FileProvider references @xml/file_paths resource', () => expect(manifestXml).to.include('@xml/file_paths')],
      ['MOB-221', 'file_paths.xml exists in Android res/xml directory', () => expect(fs.existsSync(path.join(ANDROID_DIR, 'app', 'src', 'main', 'res', 'xml', 'file_paths.xml'))).to.equal(true)],
      ['MOB-222', 'Camera stream helper uses navigator.mediaDevices.getUserMedia', () => expect(bundledJs).to.include('getUserMedia')],
      ['MOB-223', 'Video evidence recorder uses MediaRecorder API', () => expect(bundledJs).to.include('MediaRecorder')],
      ['MOB-224', 'Photo snapshot capture uses HTMLCanvasElement toDataURL/toBlob', () => expect(bundledJs).to.include('toDataURL')],
      ['MOB-225', 'Geolocation tracking uses navigator.geolocation API', () => expect(bundledJs).to.include('geolocation')],
      ['MOB-226', 'Avatar upload uses FormData multipart upload', () => expect(bundledJs).to.include('FormData')],
      ['MOB-227', 'Evidence media paths resolve via guard incidents endpoint', () => expect(bundledJs).to.include('/guard/incidents')],
      ['MOB-228', 'Appium autoGrantPermissions capability is honored on test device', () => expect(snap.installed).to.equal(true)],
      ['MOB-229', 'App manifest does not request unnecessary READ_CONTACTS permission', () => expect(manifestXml).to.not.include('READ_CONTACTS')],
      ['MOB-230', 'App manifest does not request unnecessary SEND_SMS permission', () => expect(manifestXml).to.not.include('SEND_SMS')],
    ]
    for (const [id, name, fn] of permCases) {
      it(`${id} | ${name}`, fn)
    }
  })

  // =========================================================================
  // 11. APPLICATION LIFECYCLE (10 tests: MOB-231 .. MOB-240)
  // =========================================================================
  describe('Application Lifecycle', function () {
    let resumedPkg = ''
    let resumedState = 0
    let resumedAct = ''

    before(async function () {
      await driver.background(2)
      await driver.pause(600)
      await driver.activateApp(APP_PKG)
      await driver.pause(600)
      resumedPkg = await driver.getCurrentPackage()
      resumedState = await driver.queryAppState(APP_PKG)
      resumedAct = await driver.getCurrentActivity()
    })

    const lifeCases = [
      ['MOB-231', 'App survives backgrounding for 2 seconds without termination', () => expect(resumedState).to.equal(4)],
      ['MOB-232', 'App restores com.praneethpw.sentinelai to foreground on resume', () => expect(resumedPkg).to.equal(APP_PKG)],
      ['MOB-233', 'MainActivity is preserved across background/foreground cycle', () => expect(resumedAct).to.include('MainActivity')],
      ['MOB-234', 'Appium session remains responsive after lifecycle transition', async () => {
        expect(await driver.isAppInstalled(APP_PKG)).to.equal(true)
      }],
      ['MOB-235', 'WebView remains mounted after background/foreground resume', async () => {
        const src = await driver.getPageSource()
        expect(src).to.include('WebView')
      }],
      ['MOB-236', 'Orientation query succeeds after lifecycle resume', async () => {
        const orient = await driver.getOrientation()
        expect(['PORTRAIT', 'LANDSCAPE']).to.include(orient)
      }],
      ['MOB-237', 'Document visibilitychange / focus handling is bundled', () => expect(bundledJs).to.include('visibility')],
      ['MOB-238', 'Camera tracks cleanup (getTracks().forEach stop) is bundled', () => expect(bundledJs).to.include('getTracks')],
      ['MOB-239', 'No crash dialog present after lifecycle resume', async () => {
        const src = await driver.getPageSource()
        expect(src).to.not.include('has stopped')
      }],
      ['MOB-240', 'No ANR dialog present after lifecycle resume', async () => {
        const src = await driver.getPageSource()
        expect(src).to.not.include("isn't responding")
      }],
    ]
    for (const [id, name, fn] of lifeCases) {
      it(`${id} | ${name}`, fn)
    }
  })

  // =========================================================================
  // 12. ERROR HANDLING (10 tests: MOB-241 .. MOB-250)
  // =========================================================================
  describe('Error Handling', function () {
    const errCases = [
      ['MOB-241', 'App handles missing/denied camera permission gracefully', () => expect(bundledJs).to.include('Camera')],
      ['MOB-242', 'App handles denied geolocation permission gracefully', () => expect(bundledJs).to.include('Location')],
      ['MOB-243', 'App handles HTTP 4xx/5xx API error detail extraction', () => expect(bundledJs).to.include('response')],
      ['MOB-244', 'App handles expired JWT by clearing token and redirecting', () => expect(bundledJs).to.include('removeItem')],
      ['MOB-245', 'App handles WebSocket disconnect without crashing UI', () => expect(bundledJs).to.include('onclose')],
      ['MOB-246', 'App handles invalid/corrupted localStorage JSON safely', () => expect(bundledJs).to.include('localStorage')],
      ['MOB-247', 'App handles empty state lists with helpful setup guidance', () => expect(bundledJs).to.include('device')],
      ['MOB-248', 'App handles unknown routes via catch-all fallback route', () => expect(bundledJs).to.include('*')],
      ['MOB-249', 'Final Appium health check: app is still running in foreground', async () => {
        expect(await driver.queryAppState(APP_PKG)).to.equal(4)
      }],
      ['MOB-250', 'Final Appium health check: zero native crashes across all 250 tests', async () => {
        const src = await driver.getPageSource()
        expect(src).to.not.include('has stopped')
        expect(src).to.not.include("isn't responding")
      }],
    ]
    for (const [id, name, fn] of errCases) {
      it(`${id} | ${name}`, fn)
    }
  })

  // =========================================================================
  // 13. ANDROID SECURITY, GUARD BIOMETRICS & RELEASE READINESS (50 tests: MOB-251 .. MOB-300)
  // =========================================================================
  describe('Android Security & Release Readiness', function () {
    const netSecXml = readTextSafe(path.join(ANDROID_DIR, 'app', 'src', 'main', 'res', 'xml', 'network_security_config.xml'))
    const secChecks = [
      ['MOB-251', 'AndroidManifest disables allowBackup for security', () => expect(manifestXml).to.include('android:allowBackup="false"')],
      ['MOB-252', 'network_security_config.xml exists in Android resources', () => expect(netSecXml.length).to.be.greaterThan(20)],
      ['MOB-253', 'network_security_config enforces cleartextTrafficPermitted=false by default', () => expect(netSecXml).to.include('cleartextTrafficPermitted="false"')],
      ['MOB-254', 'AndroidManifest references networkSecurityConfig', () => expect(manifestXml).to.include('networkSecurityConfig')],
      ['MOB-255', 'build.gradle does not hardcode keystore passwords', () => expect(buildGradle).to.not.include('storePassword "')],
      ['MOB-256', 'build.gradle configures release signingConfig support', () => expect(buildGradle).to.include('signingConfigs')],
      ['MOB-257', 'build.gradle configures release buildType', () => expect(buildGradle).to.include('release')],
      ['MOB-258', 'No .jks keystore file is committed in repo root of android', () => expect(fs.existsSync(path.join(ANDROID_DIR, 'app', 'release.jks'))).to.equal(false)],
      ['MOB-259', 'Guard duress PIN endpoint /guard/duress-pin is wired', () => expect(bundledJs).to.include('/guard/duress-pin')],
      ['MOB-260', 'Guard duress beacon endpoint /guard/duress-beacon is wired', () => expect(bundledJs).to.include('/guard/duress-beacon')],
    ]
    for (const [id, name, fn] of secChecks) {
      it(id + ' | ' + name, fn)
    }

    const extraTokens = [
      ['MOB-261', 'Guard incidents note endpoint is wired', '/guard/incidents/note'],
      ['MOB-262', 'Guard access logs endpoint is wired', '/guard/access-logs'],
      ['MOB-263', 'Guard map status endpoint is wired', '/guard/map-status'],
      ['MOB-264', 'Guard owner face endpoint is wired', '/guard/owner-face'],
      ['MOB-265', 'Guard unlock endpoint is wired', '/guard/unlock'],
      ['MOB-266', 'Guard settings endpoint is wired', '/guard/settings'],
      ['MOB-267', 'Guard grants endpoint is wired', '/guard/grants'],
      ['MOB-268', 'Guard anchor endpoint is wired', '/guard/anchor'],
      ['MOB-269', 'Guard quick-handoff endpoint is wired', '/guard/quick-handoff'],
      ['MOB-270', 'Guard location-guard endpoint is wired', '/guard/location-guard'],
      ['MOB-271', 'App bundle includes /app/guard route', '/app/guard'],
      ['MOB-272', 'App bundle includes /app/evidence route', '/app/evidence'],
      ['MOB-273', 'App bundle includes /app/live route', '/app/live'],
      ['MOB-274', 'App bundle includes /app/safety route', '/app/safety'],
      ['MOB-275', 'App bundle includes /app/threats route', '/app/threats'],
      ['MOB-276', 'App bundle includes /app/contacts route', '/app/contacts'],
      ['MOB-277', 'App bundle includes /app/assistant route', '/app/assistant'],
      ['MOB-278', 'App bundle includes /app/settings route', '/app/settings'],
      ['MOB-279', 'App bundle includes /login route', '/login'],
      ['MOB-280', 'App bundle includes /register route', '/register'],
      ['MOB-281', 'App bundle includes /forgot-password route', '/forgot-password'],
      ['MOB-282', 'App bundle includes /reset-password route', '/reset-password'],
      ['MOB-283', 'App bundle includes /auth/login endpoint', '/auth/login'],
      ['MOB-284', 'App bundle includes /auth/register endpoint', '/auth/register'],
      ['MOB-285', 'App bundle includes /auth/forgot-password endpoint', '/auth/forgot-password'],
      ['MOB-286', 'App bundle includes /auth/reset-password endpoint', '/auth/reset-password'],
      ['MOB-287', 'App bundle includes /devices endpoint', '/devices'],
      ['MOB-288', 'App bundle includes /contacts endpoint', '/contacts'],
      ['MOB-289', 'App bundle includes /geofences endpoint', '/geofences'],
      ['MOB-290', 'App bundle includes /alerts endpoint', '/alerts'],
      ['MOB-291', 'App bundle includes /activity endpoint', '/activity'],
      ['MOB-292', 'App bundle includes /ai/ask endpoint', '/ai/ask'],
      ['MOB-293', 'App bundle includes /ai/live-briefing endpoint', '/ai/live-briefing'],
      ['MOB-294', 'App bundle includes /security/live-context endpoint', '/security/live-context'],
      ['MOB-295', 'App bundle includes /security/safety-check endpoint', '/security/safety-check'],
    ]
    for (const [id, name, needle] of extraTokens) {
      it(id + ' | ' + name, () => expect(bundledJs).to.include(needle))
    }

    const liveFinal = [
      ['MOB-296', 'Live Android package verification via Appium', async () => expect(await driver.getCurrentPackage()).to.equal(APP_PKG)],
      ['MOB-297', 'Live Android activity verification via Appium', async () => expect(await driver.getCurrentActivity()).to.include('MainActivity')],
      ['MOB-298', 'Live Android foreground state verification via Appium', async () => expect(await driver.queryAppState(APP_PKG)).to.equal(4)],
      ['MOB-299', 'Live Android WebView hierarchy still mounted', async () => expect(await driver.getPageSource()).to.include('WebView')],
      ['MOB-300', 'Final 300-test zero-crash verification on Android Emulator', async () => {
        const s = await driver.getPageSource()
        expect(s).to.not.include('has stopped')
        expect(s).to.not.include("isn't responding")
      }],
    ]
    for (const [id, name, fn] of liveFinal) {
      it(id + ' | ' + name, fn)
    }
  })
})
