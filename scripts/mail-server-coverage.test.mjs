import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineCoverage } from './mail-server-coverage.mjs';

const report = `<coverage><packages><package><classes>
<class name="A" filename="E:\\repo\\apps\\mail\\server\\src\\Runova.Mail\\Mail\\A.cs"><lines>
<line number="1" hits="1" branch="False" /><line number="2" hits="0" branch="False" /></lines></class>
<class name="A.Inner" filename="E:\\repo\\apps\\mail\\server\\src\\Runova.Mail\\Mail\\A.cs"><lines>
<line number="2" hits="3" branch="False" /><line number="3" hits="0" branch="False" /></lines></class>
<class name="M" filename="/repo/apps/mail/server/src/Runova.Mail/Data/Migrations/M.cs"><lines>
<line number="1" hits="0" branch="False" /></lines></class>
<class name="T" filename="/repo/apps/mail/server/tests/Runova.Mail.Tests/T.cs"><lines>
<line number="1" hits="0" branch="False" /></lines></class>
</classes></package></packages></coverage>`;

test('a line counts as covered when any class in the file ran it', () => {
  const { files, percent } = lineCoverage(report);
  assert.deepEqual(files, [{ name: 'Mail/A.cs', percent: (2 / 3) * 100, missing: [3] }]);
  assert.equal(percent, (2 / 3) * 100);
});

test('a report with none of our files fails loudly instead of passing as full', () => {
  assert.throws(() => lineCoverage('<coverage />'), /no mail server files/);
});
