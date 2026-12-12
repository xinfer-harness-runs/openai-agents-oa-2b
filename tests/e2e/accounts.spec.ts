import {test,expect} from './fixtures.js'
import {randomUUID} from 'node:crypto'

test('two people join a private table and play with two model seats',async({page,browser})=>{
  test.setTimeout(30000)
  const friend=await browser.newPage()
  try{
    const users=[page,friend].map((page,i)=>({page,email:randomUUID()+'@example.org',name:['Mei','Lin'][i]}))
    for(const u of users){
      await u.page.goto('/')
      await u.page.getByRole('link',{name:'Sign up',exact:true}).click()
      await u.page.getByLabel('Email',{exact:true}).fill(u.email)
      await u.page.getByLabel('Display name').fill(u.name)
      await u.page.getByLabel('Password',{exact:true}).fill('longpassword')
      await u.page.getByRole('button',{name:'Sign up',exact:true}).click()
      await u.page.waitForURL('**/signin')
      await u.page.getByLabel('Email',{exact:true}).fill(u.email)
      await u.page.getByLabel('Password',{exact:true}).fill('longpassword')
      await u.page.getByRole('button',{name:'Sign in',exact:true}).click()
      await expect(u.page.getByRole('list',{name:'Invitations'})).toBeVisible()
    }
    await page.getByRole('button',{name:'Create private table'}).click()
    await page.getByLabel('Invite by email').fill(users[1].email)
    await page.getByRole('button',{name:'Invite',exact:true}).click()
    await friend.getByRole('list',{name:'Invitations'}).getByRole('link',{name:/Mei/}).click()
    await friend.getByRole('button',{name:'Join',exact:true}).click()
    await expect(page.getByRole('list',{name:'seats'})).toContainText('Lin')
    await page.getByRole('button',{name:'Add AI player',exact:true}).click()
    await expect(page.getByRole('list',{name:'seats'})).toContainText('AI player')
    await page.getByRole('button',{name:'Add AI player',exact:true}).click()
    await page.getByRole('button',{name:'Start match'}).click()
    await Promise.all(users.map(u=>u.page.waitForURL('**/play/**')))
    let acted=false
    for(let i=0;i<50&&!acted;i++){
      for(const u of users){
        if((await u.page.getByRole('status',{name:'turn',exact:true}).textContent())==='Your turn'){
          await u.page.getByRole('button',{name:'Hint',exact:true}).click()
          const play=u.page.getByRole('button',{name:'Play',exact:true})
          const button=await play.isEnabled()?play:u.page.getByRole('button',{name:'Pass',exact:true})
          await button.click()
          await expect(u.page.getByRole('status',{name:'turn',exact:true})).not.toHaveText('Your turn')
          acted=true
          break
        }
      }
      if(!acted) await new Promise(resolve=>setTimeout(resolve,100))
    }
    expect(acted).toBe(true)
  } finally {await friend.close()}
})

test('Add bot fills the lowest free seat when the host sees an older seat list', async ({ page, request }) => {
  const credentials = { email: randomUUID() + '@example.org', password: 'longpassword', displayName: 'Host' }
  await request.post('/api/signup', { data: credentials })
  const signin = await request.post('/api/signin', { data: credentials })
  const { token } = await signin.json()
  const headers = { Authorization: 'Bearer ' + token }
  const created = await request.post('/api/tables', { headers, data: { private: true, roomVoice: false } })
  const { tableId } = await created.json()
  const path = '/api/tables/' + tableId
  const initial = await (await request.get(path, { headers })).json()
  await page.addInitScript(token => localStorage.setItem('session', token), token)
  await page.route('**' + path, route => route.fulfill({ json: initial }))
  await page.goto('/tables/' + tableId)
  await expect(page.getByRole('listitem').nth(1)).toContainText('empty')
  const occupied = await request.post(path + '/seats/1/ai', { headers, data: { kind: 'model' } })
  expect(occupied.ok()).toBe(true)

  const added = page.waitForResponse(response => response.url().endsWith('/ai') && response.request().method() === 'POST')
  await page.getByRole('button', { name: 'Add bot' }).click()
  expect((await added).status()).toBe(200)
  const updated = await (await request.get(path, { headers })).json()
  expect(updated.seats.slice(1)).toEqual(['model', 'bot', 'empty'])
})
