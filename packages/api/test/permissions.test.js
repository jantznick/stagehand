import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { grant, makeOrganization, makeUser, permissions, prisma, provision, reset, resourcesOf } from './helpers.js';

const { LEVELS, checkPermission, getEffectiveActions, getVisibleResourceIds, isOrganizationMember, resolveGrantableRole } = permissions;
const ACTIONS = provision.PERMISSIONS.map(([action]) => action);
let one;
let two;

before(async () => {
  await reset();
  one = await makeOrganization('one');
  two = await makeOrganization('two');
});
after(() => prisma.$disconnect());

const idAt = (tree, level) => (level === 'organization' ? tree.organization.id : tree[level].id);

for (const role of ['Admin', 'Editor', 'Reader']) {
  for (const level of LEVELS) {
    test(`${role} on one ${level}: that place and below, nothing else`, async () => {
      const user = await makeUser();
      const place = idAt(one, level);
      await grant(user.id, level, place, one.roleIds[role]);
      const allowed = new Set(provision.DEFAULT_ROLES[role].actions);

      for (const [type, id, path] of resourcesOf(one)) {
        const inside = path.includes(place);
        const actions = await getEffectiveActions(user, type, id);
        for (const action of ACTIONS) {
          assert.equal(actions.has(action), inside && allowed.has(action), `${action} on ${type} ${path.length}`);
        }
      }
      for (const [type, id] of resourcesOf(two)) {
        assert.equal((await getEffectiveActions(user, type, id)).size, 0, `other organization's ${type}`);
      }
      for (const type of LEVELS) {
        const expected = resourcesOf(one).filter(([t, , path]) => t === type && path.includes(place)).map(([, id]) => id);
        assert.deepEqual((await getVisibleResourceIds(user, type)).sort(), expected.sort(), `visible ${type}s`);
      }
      assert.equal(await isOrganizationMember(user, one.organization.id), true);
      assert.equal(await isOrganizationMember(user, two.organization.id), false);
    });
  }
}

test('someone without any role gets nothing', async () => {
  const user = await makeUser();
  for (const [type, id] of [...resourcesOf(one), ...resourcesOf(two)]) {
    assert.equal((await getEffectiveActions(user, type, id)).size, 0);
  }
  for (const type of LEVELS) assert.deepEqual(await getVisibleResourceIds(user, type), []);
});

for (const level of ['organization', 'company', 'team', 'project']) {
  test(`a role held by a team on one ${level} reaches its members there and below only`, async () => {
    const member = await makeUser();
    const holder = one.companies[1].teams[1];
    await prisma.teamMember.create({ data: { userId: member.id, teamId: holder.id } });
    const place = level === 'team' ? holder.id : idAt(one, level);
    const row = await prisma.membership.create({
      data: { teamId: holder.id, roleId: one.roleIds.Reader, ...(level === 'team' ? {} : { [`${level}Id`]: place }) },
    });
    for (const [type, id, path] of [...resourcesOf(one), ...resourcesOf(two)]) {
      assert.equal(await checkPermission(member, 'project:read', type, id), path.includes(place), `${type} at depth ${path.length}`);
    }
    await prisma.membership.delete({ where: { id: row.id } });
    assert.deepEqual(await getVisibleResourceIds(member, 'project'), []);
  });
}

test("one person's role on a team is not shared with the team's members", async () => {
  const [lead, member] = [await makeUser(), await makeUser()];
  await grant(lead.id, 'team', one.team.id, one.roleIds.Admin);
  await prisma.teamMember.create({ data: { userId: member.id, teamId: one.team.id } });
  assert.equal(await checkPermission(lead, 'team:update', 'team', one.team.id), true);
  assert.equal(await checkPermission(member, 'team:read', 'team', one.team.id), false);
});

test("a role counts only in the organization that owns it, and a team can't carry one from elsewhere", async () => {
  const [user, member] = [await makeUser(), await makeUser()];
  await grant(user.id, 'project', one.project.id, two.roleIds.Admin);
  assert.equal(await checkPermission(user, 'project:read', 'project', one.project.id), false);
  assert.deepEqual(await getVisibleResourceIds(user, 'project'), []);

  await prisma.teamMember.create({ data: { userId: member.id, teamId: two.team.id } });
  await prisma.membership.create({ data: { teamId: two.team.id, projectId: one.project.id, roleId: one.roleIds.Admin } });
  assert.equal(await checkPermission(member, 'project:read', 'project', one.project.id), false);
  assert.deepEqual(await getVisibleResourceIds(member, 'project'), []);
});

test('ids that are missing, unknown or not text give nothing', async () => {
  const user = await makeUser();
  await grant(user.id, 'organization', one.organization.id, one.roleIds.Admin);
  for (const id of [undefined, null, '', 'unknown', { not: '' }, [one.project.id]]) {
    for (const type of LEVELS) assert.equal(await checkPermission(user, 'project:read', type, id), false);
  }
  assert.equal(await checkPermission(user, 'project:read', 'constructor', one.project.id), false);
  assert.equal(await checkPermission(null, 'project:read', 'project', one.project.id), false);
});

test('a role can only be handed out in its own organization, by someone who has all of it', async () => {
  const [admin, editor] = [await makeUser(), await makeUser()];
  await grant(admin.id, 'company', one.company.id, one.roleIds.Admin);
  await grant(editor.id, 'company', one.company.id, one.roleIds.Editor);
  const give = (user, given) => resolveGrantableRole(user, 'company', one.company.id, given);
  assert.equal((await give(admin, { role: 'READER' })).id, one.roleIds.Reader);
  assert.equal((await give(admin, { roleId: one.roleIds.Admin })).id, one.roleIds.Admin);
  assert.equal(await give(admin, { roleId: two.roleIds.Reader }), null);
  assert.equal(await give(editor, { role: 'Admin' }), null);
  assert.equal(await give(admin, {}), null);
});
