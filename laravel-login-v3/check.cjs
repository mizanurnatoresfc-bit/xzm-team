const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    for (const width of [320,390,768,1366]) {
      const page = await browser.newPage({viewport:{width,height:844}});
      page.setDefaultTimeout(5000);
      await page.goto(process.env.APP_URL + '/login');
      assert(await page.evaluate(() => document.images[0].naturalWidth > 0 &&
        document.documentElement.scrollWidth <= innerWidth));
      await page.click('nav [lang=en]');
      assert.equal(await page.textContent('h1'),'Welcome');
      await page.click('#eye');
      assert.equal(await page.getAttribute('#password','type'),'text');
      await page.click('#eye');
      assert.equal(await page.getAttribute('#password','type'),'password');
      for(const key of ['#help','#forgot']){
        await page.click(key);
        await page.click('dialog button');
      }
      await page.click('nav [lang=bn]');
      assert.equal(await page.textContent('h1'),'স্বাগতম');
      await page.close();
      console.log('Browser OK',width);
    }
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
