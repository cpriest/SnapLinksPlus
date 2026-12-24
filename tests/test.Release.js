'use strict';

/* global test, expect, describe, require, __dirname, process */

/**
 * Runs the script of release.yml's Edge Add-ons step as the runner does, with its curl sent to a local stand-in for the store.
 * Only on Linux, as the job does, and with jq, which the runner has.
 */

const fs   = require('fs'),
	  http = require('http'),
	  os   = require('os'),
	  path = require('path');
const { spawn, spawnSync } = require('child_process');

const Workflow = fs.readFileSync(path.resolve(__dirname, '../.github/workflows/release.yml'), 'utf8');
const Job      = Workflow.slice(Workflow.indexOf('\n  edge-add-ons:'));
const Script   = Job.slice(Job.indexOf('        run: |\n') + 15).replace(/^ {10}/gm, '');

const Api       = 'https://api.addons.microsoftedge.microsoft.com',
	  Succeeded = [200, '{"status":"Succeeded"}'];

/**
 * @param {object} [answers]    The store's answers by step (upload, uploadStatus, publish, publishStatus): [HTTP status, body], or
 *                              'drop' to close the connection.  A list of these answers one request after the other, the last one stays.
 * @return {Promise<{code: number, output: string, requests: object[]}>}
 */
async function release(answers = {}) {
	let requests = [],
		replies  = { upload: [202, ''], uploadStatus: Succeeded, publish: [202, ''], publishStatus: Succeeded, ...answers };

	let server = http.createServer((req, res) => {
		let body = '';
		req.on('data', data => { body += data; }).on('end', () => {
			let step  = (req.url.includes('/draft/') ? 'upload' : 'publish') + (req.method == 'GET' ? 'Status' : ''),
				reply = replies[step];

			requests.push({ step, url: req.url, headers: req.headers, body });
			if(Array.isArray(reply[0]) || reply[0] == 'drop')
				reply = reply.length > 1 ? reply.shift() : reply[0];
			if(reply == 'drop')
				return req.socket.destroy();
			res.writeHead(reply[0], reply[0] == 202 ? { Location: `${step}-id` } : {}).end(reply[1]);
		});
	});
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

	let dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snaplinks-release-'));
	fs.mkdirSync(path.join(dir, 'release-zips/chrome'), { recursive: true });
	fs.writeFileSync(path.join(dir, 'release-zips/chrome/snap_links.zip'), 'the package');

	let mocks = `curl() { command curl "\${@/#${Api.replaceAll('/', '\\/')}/http://127.0.0.1:${server.address().port}}"; }\nsleep() { :; }\n`,
		bash  = spawn('bash', ['-e', '-c', mocks + Script], { cwd: dir, env: {
			...process.env, CHROME_MANIFEST_VERSION: '3', RELEASE_TAG: 'v1.2.3', EDGE_CLIENT_ID: 'client', EDGE_API_KEY: 'secret-key', EDGE_PRODUCT_ID: 'product',
		} }),
		output = '',
		add    = data => { output += data; };

	bash.stdout.on('data', add);
	bash.stderr.on('data', add);
	let code = await new Promise(resolve => bash.on('close', resolve));

	server.close();
	fs.rmSync(dir, { recursive: true, force: true });
	return { code, output, requests };
}

const canRun = process.platform == 'linux' && spawnSync('jq', ['--version']).status === 0;

(canRun ? describe : describe.skip)('release.yml: Microsoft Edge Add-ons', () => {
	test('uploads the Chrome package, waits, then submits it and waits', async () => {
		let { code, requests } = await release({ uploadStatus: [[200, '{"status":"InProgress"}'], Succeeded] });

		expect(code).toBe(0);
		expect(requests.map(({ step, url }) => [step, url.replace('/v1/products/product/submissions', '')])).toEqual([
			['upload', '/draft/package'],
			['uploadStatus', '/draft/package/operations/upload-id'],
			['uploadStatus', '/draft/package/operations/upload-id'],
			['publish', ''],
			['publishStatus', '/operations/publish-id'],
		]);
		expect(requests[0].body).toBe('the package');
		expect(JSON.parse(requests[3].body)).toEqual({ notes: 'Snap Links v1.2.3' });
		for(let { headers } of requests)
			expect([headers.authorization, headers['x-clientid']]).toEqual(['ApiKey secret-key', 'client']);
	});

	test.each([
		['an expired API key', { upload: [401, ''] }, /::error::.*Renewing the Edge API key/, ['upload']],
		['a wrong product id', { upload: [404, ''] }, /::error::.*EDGE_PRODUCT_ID/, ['upload']],
		['another refusal, with the answer', { upload: [429, 'Too many requests'] }, /::error::.*429: Too many requests/, ['upload']],
		['a package the store rejects, without submitting it', { uploadStatus: [200, '{"status":"Failed","message":"Bad package"}'] },
			/::error::.*Bad package/, ['upload', 'uploadStatus']],
		['a version still in review', { publishStatus: [200, '{"status":"Failed","errorCode":"InProgressSubmission"}'] },
			/::error::.*InProgressSubmission/, ['upload', 'uploadStatus', 'publish', 'publishStatus']],
	])('fails with a clear message on %s', async (_label, answers, message, steps) => {
		let { code, output, requests } = await release(answers);

		expect(code).not.toBe(0);
		expect(output).toMatch(message);
		expect(output).not.toContain('secret-key');
		expect(requests.map(({ step }) => step)).toEqual(steps);
	});

	test('a connection lost while waiting does not fail the release', async () => {
		let { code } = await release({ uploadStatus: ['drop', Succeeded] });

		expect(code).toBe(0);
	});
});

test('release.yml: the Edge job runs only when switched on, and no other job waits for it', () => {
	expect(Job).toMatch(/^\s+if: vars\.PUBLISH_TO_EDGE == 'true'$/m);
	expect(Job).toMatch(/^\s+needs: build$/m);
	expect(Workflow).not.toMatch(/needs:.*edge-add-ons/);
});
