import { describe, expect, test } from 'bun:test';
import { validateServerUrl } from './server-client';

const read = async (relative: string): Promise<string> =>
	await Bun.file(new URL(relative, import.meta.url)).text();

const MAIN_MANIFEST = '../../../android/app/src/main/AndroidManifest.xml';
const DEBUG_MANIFEST = '../../../android/app/src/debug/AndroidManifest.xml';
const DEBUG_NETWORK_CONFIG = '../../../android/app/src/debug/res/xml/network_security_config_debug.xml';
const MAIN_ACTIVITY = '../../../android/app/src/main/java/com/michaelobele/kirifina/MainActivity.java';
const CAPACITOR_CONFIG = '../../../capacitor.config.ts';

describe('Android debug-only cleartext allowance', () => {
	test('release manifest stays HTTPS-only (no cleartext, no network config)', async () => {
		const manifest = await read(MAIN_MANIFEST);
		expect(manifest).not.toContain('usesCleartextTraffic="true"');
		expect(manifest).not.toContain('networkSecurityConfig');
	});

	test('capacitor config does not enable mixed content globally', async () => {
		const config = await read(CAPACITOR_CONFIG);
		expect(config).not.toContain('allowMixedContent');
	});

	test('debug overlay permits cleartext via the debug network config', async () => {
		const manifest = await read(DEBUG_MANIFEST);
		expect(manifest).toContain('android:usesCleartextTraffic="true"');
		expect(manifest).toContain('android:networkSecurityConfig="@xml/network_security_config_debug"');
	});

	test('debug network config permits cleartext for loopback hosts only', async () => {
		const config = await read(DEBUG_NETWORK_CONFIG);
		expect(config).toContain('<base-config cleartextTrafficPermitted="false"');
		expect(config).toContain('<domain-config cleartextTrafficPermitted="true">');
		expect(config).toContain('>localhost</domain>');
		expect(config).toContain('>127.0.0.1</domain>');
	});

	test('MainActivity gates mixed content on the debug build flag', async () => {
		const activity = await read(MAIN_ACTIVITY);
		expect(activity).toContain('BuildConfig.DEBUG');
		expect(activity).toContain('allowsLocalHttpSync');
		expect(activity).toContain('setAcceptThirdPartyCookies');
		expect(activity).toContain('MIXED_CONTENT_ALWAYS_ALLOW');
		expect(activity).toContain('getBridge().getWebView()');
	});

	test('client URL rule is unchanged: http only for loopback, https elsewhere', () => {
		expect(validateServerUrl('http://localhost:3100').ok).toBe(true);
		expect(validateServerUrl('http://127.0.0.1:3100').ok).toBe(true);
		expect(validateServerUrl('http://sync.example.com').ok).toBe(false);
		expect(validateServerUrl('https://sync.example.com').ok).toBe(true);
	});
});
