const { By, until } = require('selenium-webdriver')

class BasePage {
  constructor(driver, baseUrl) {
    this.driver = driver
    this.baseUrl = baseUrl
  }
  async open(path = '/') {
    await this.driver.get(`${this.baseUrl}${path}`)
  }
  async waitVisible(css, timeout = 12000) {
    const el = await this.driver.wait(until.elementLocated(By.css(css)), timeout)
    await this.driver.wait(until.elementIsVisible(el), timeout)
    return el
  }
  async textOf(css) {
    const el = await this.waitVisible(css)
    return el.getText()
  }
}

module.exports = { BasePage }
