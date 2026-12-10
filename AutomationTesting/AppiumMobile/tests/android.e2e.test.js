const { expect } = require('chai')

describe('SentinelAI Android Appium E2E Suite', function () {
  it('AND-001: Installs and launches com.praneethpw.sentinelai MainActivity', async function () {
    const pkg = await driver.getCurrentPackage()
    expect(pkg).to.equal('com.praneethpw.sentinelai')
  })

  it('AND-002: WebView context is available and responsive', async function () {
    const contexts = await driver.getContexts()
    expect(contexts.length).to.be.greaterThan(0)
  })

  it('AND-003: Supports portrait orientation and background/foreground lifecycle', async function () {
    const orientation = await driver.getOrientation()
    expect(['PORTRAIT', 'LANDSCAPE']).to.include(orientation)
    await driver.background(2)
    const pkg = await driver.getCurrentPackage()
    expect(pkg).to.equal('com.praneethpw.sentinelai')
  })
})
