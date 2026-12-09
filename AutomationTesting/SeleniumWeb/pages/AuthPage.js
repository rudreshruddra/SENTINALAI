const { By } = require('selenium-webdriver')
const { BasePage } = require('./BasePage')

class AuthPage extends BasePage {
  async openLogin() { await this.open('/login') }
  async openRegister() { await this.open('/register') }
  async openForgot() { await this.open('/forgot-password') }

  async submitLogin(email, password) {
    const emailInput = await this.waitVisible('input[type="email"]')
    await emailInput.clear()
    await emailInput.sendKeys(email)
    const pwInput = await this.waitVisible('input[type="password"]')
    await pwInput.clear()
    await pwInput.sendKeys(password)
    const btn = await this.driver.findElement(By.css('form button:not([type="button"])'))
    await btn.click()
  }

  async submitRegister(fullName, email, password) {
    const nameInput = await this.waitVisible('input[placeholder="Your full name"]')
    await nameInput.sendKeys(fullName)
    await this.submitLogin(email, password)
  }
}

module.exports = { AuthPage }
