import {chromium} from 'playwright-core'
import {openFixture} from '../tests/browser/fixture.mjs'

const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||'chrome',headless:true})
try{
  const context=await browser.newContext({viewport:{width:1060,height:900},timezoneId:'Asia/Shanghai'})
  const {page,errors}=await openFixture(context,{fixedTime:Date.parse('2026-12-12T11:35:03Z')})
  // The gallery shows only the plugin page. The floating widget belongs to the outer host.
  await page.evaluate(()=>{document.querySelector('aside').hidden=true})
  for(const theme of ['light','dark']){
    await page.emulateMedia({colorScheme:theme})
    await page.evaluate(theme=>{
      const palette=theme==='dark'?
        {text:'#f9fafb','text-muted':'#cfd3d6',surface:'#2c2c2e',bg:'#232324',border:'#ffffff1f',accent:'#7aaaff',danger:'#f25a5a'}:
        {text:'#0f1115','text-muted':'#61666b',surface:'#fff',bg:'#fff',border:'#0000001a',accent:'#4176e6',danger:'#ec1313'}
      const style=document.body.style
      style.colorScheme=theme
      style.background=palette.bg
      for(const [key,value] of Object.entries(palette))style.setProperty('--cx-page-'+key,value)
    },theme)
    await page.locator('.sb').screenshot({path:theme==='dark'?'assets/preview-dark.png':'assets/preview.png'})
  }
  const remote=await openFixture(context,{fixedTime:Date.parse('2026-12-12T11:35:03Z')})
  await remote.page.evaluate(()=>{
    document.querySelector('aside').hidden=true
    document.body.style.background='#fff'
    fixture.host.email='backup@example.com'
    fixture.backups=[{id:'one',name:'备用 1',email:'studio@example.com',revision:'a'.repeat(64)},
      {id:'two',name:'备用 2',email:'backup@example.com',revision:'b'.repeat(64)}]
    fixture.setScope('remote-peer:demo')
  })
  await remote.page.locator('.sb-head [data-device=quota]').click()
  await remote.page.locator('.sb-pick').waitFor()
  await remote.page.mouse.move(0,0)
  await remote.page.locator('.sb').screenshot({path:'assets/preview-remote.png'})
  const quick=await browser.newContext({viewport:{width:460,height:620},deviceScaleFactor:2,timezoneId:'Asia/Shanghai'})
  const picker=await openFixture(quick,{fixedTime:Date.parse('2026-12-12T11:35:03Z')})
  await picker.page.evaluate(()=>{document.querySelector('main').hidden=true})
  await picker.page.locator('.sq-trigger').click()
  await picker.page.locator('.sq-row').nth(2).waitFor()
  await picker.page.locator('.sq-panel').screenshot({path:'assets/preview-panel.png'})
  if(errors.length||picker.errors.length||remote.errors.length)throw Error('Unable to render demo')
  // A transparent, neutral mark also works in the host's 16px plugin tabs.
  const icons=await browser.newContext({viewport:{width:1060,height:900},deviceScaleFactor:4})
  const {page:icon}=await openFixture(icons)
  await icon.evaluate(()=>{
    document.querySelector('main').hidden=true
    document.body.style.background='transparent'
    const trigger=document.querySelector('aside').shadowRoot.querySelector('.sq-trigger')
    Object.assign(trigger.style,{width:'32px',height:'32px',color:'#77808a',background:'transparent'})
    Object.assign(trigger.querySelector('svg').style,{width:'32px',height:'32px',strokeWidth:'1.7'})
  })
  await icon.locator('.sq-trigger').screenshot({path:'assets/icon.png',omitBackground:true})
}finally{await browser.close()}
