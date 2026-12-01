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
      script: "./scripts/facebook_messenger_campaign.js",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "300M",
      env: {
        NODE_ENV: "production"
      }
    },
    {
      name: "zomoroda-email",
      script: "./run_email.js",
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
      name: "zomoroda-social",
      script: "./scripts/run_social_campaign.js",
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
