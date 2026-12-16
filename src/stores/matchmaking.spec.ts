import { createPinia, setActivePinia } from 'pinia'
import { expect, it } from 'vitest'
import { useAdminStore } from './admin'
import { useAutoPairingCommands } from './matchmaking-auto'
import { useTraitCommands } from './matchmaking-traits'
import { useMatchmakingCommands } from './matchmaking'

it.each(['撤权', '拒绝访问', '切换会话'])(
  '包分配待核实命令经同权限刷新仍保留，%s后立即清除',
  (cause) => {
    setActivePinia(createPinia())
    const admin = useAdminStore()
    admin.session = {
      token: 'synthetic',
      account: {
        id: 'synthetic-admin',
        login_name: '审核岗',
        version: 1,
        roles: ['review_operator'],
        active: true,
      },
    }
    const session = admin.session
    const activity = useMatchmakingCommands()
    const traits = useTraitCommands()
    const auto = useAutoPairingCommands()
    activity.save({
      activityID: 'activity',
      key: 'activity',
      title: '取消活动',
      path: '/activities/1/cancel',
      method: 'POST',
      body: { expected_version: 1, reason: '停办' },
    })
    traits.save({
      id: 'trait',
      key: 'trait',
      body: { expected_version: 1, reason: '审核', decision: 'approved' },
    })
    auto.save({
      kind: 'generate',
      key: 'auto',
      activityID: 'activity',
      body: { expected_version: 1 },
    })
    session.account = { ...session.account, roles: ['review_operator'] }
    const stores = [activity, traits, auto]
    expect(stores.map((store) => store.pending?.key)).toEqual(['activity', 'trait', 'auto'])
    if (cause === '撤权') session.account.roles = ['crisis_operator']
    else if (cause === '拒绝访问') admin.forbidden++
    else admin.session = { ...session, token: 'another' }
    for (const store of stores) expect(store.pending).toBeNull()
  },
)
