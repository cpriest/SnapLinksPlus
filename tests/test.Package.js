'use strict';

/* global test, expect, describe, require, __dirname */

const fs   = require('fs'),
	  path = require('path');

const root    = path.join(__dirname, '..'),
	  pkg     = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')),
	  gulpSrc = fs.readFileSync(path.join(root, 'gulpfile.js'), 'utf8');

describe('package.json', () => {
	// Dependabot gives alerts for `dependencies` the runtime scope and for `devDependencies` the development scope,
	// and the repository's auto-triage rule dismisses development alerts until a patch exists.  So a package that
	// ships in the extension must be in `dependencies`, or its alerts would be dismissed too.
	test('each package the build copies from node_modules into the extension is a runtime dependency', () => {
		let shipped = [...new Set([...gulpSrc.matchAll(/node_modules\/((?:@[^/'"]+\/)?[^/'"]+)/g)].map(m => m[1]))];

		expect(shipped).not.toEqual([]);
		for(let name of shipped) {
			expect({ name, inDependencies: name in (pkg.dependencies || {}) }).toEqual({ name, inDependencies: true });
			expect({ name, inDevDependencies: name in (pkg.devDependencies || {}) }).toEqual({ name, inDevDependencies: false });
		}
	});
});
