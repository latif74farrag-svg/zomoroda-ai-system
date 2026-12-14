module.exports = {
  apps: [
    {
      name: "zomoroda-server",
      script: "./server.js",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "300M",
      env: {
        NODE_ENV: "production",
        PORT: 3000
      }
    },
    {
      name: "zomoroda-campaigns",
      script: "./master_all_campaigns.js",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "200M",
      env: {
        NODE_ENV: "production"
      }
    },
    {
      name: "zomoroda-whatsapp",
      script: "./scripts/hotels_supplies_campaign.js",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "400M",
      env: {
        NODE_ENV: "production"
      }
    },
    {
      name: "zomoroda-facebook",
      script: "./scripts/agents/facebook_agent.js",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "250M",
      env: {
        NODE_ENV: "production"
      }
    },
    {
      name: "zomoroda-instagram",
      script: "./scripts/agents/instagram_agent.js",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "200M",
      env: {
        NODE_ENV: "production"
      }
    },
    {
      name: "zomoroda-telegram",
      script: "./scripts/agents/telegram_agent.js",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "200M",
      env: {
        NODE_ENV: "production"
      }
    },
    {
      name: "zomoroda-linkedin",
      script: "./scripts/agents/linkedin_agent.js",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "200M",
      env: {
        NODE_ENV: "production"
      }
    },
    {
      name: "zomoroda-tiktok",
      script: "./scripts/agents/tiktok_agent.js",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "200M",
      env: {
        NODE_ENV: "production"
      }
    },
    {
      name: "zomoroda-email",
      script: "./scripts/agents/email_agent.js",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "200M",
      env: {
        NODE_ENV: "production",
        SMTP_HOST: "mail.beautyhealtheg.com",
        SMTP_PORT: "465",
        SMTP_SECURE: "true",
        SMTP_USER: "a.farag@beautyhealtheg.com",
        SMTP_PASS: "hbom_3610504@SH",
        EMAIL_FROM: "a.farag@beautyhealtheg.com"
      }
    },
    {
      name: "zomoroda-elsupplier",
      script: "./scripts/elsupplier_agent.js",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "200M",
      env: {
        NODE_ENV: "production"
      }
    },
    {
      name: "zomoroda-export",
      script: "./scripts/agents/export_agent.js",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "200M",
      env: {
        NODE_ENV: "production"
      }
    },
    {
      name: "zomoroda-easyorder",
      script: "./scripts/agents/easyorders_agent.js",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "200M",
      env: {
        NODE_ENV: "production"
      }
    }
  ]
};
