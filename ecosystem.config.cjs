module.exports = {
  apps: [
    {
      name: 'agente-correos',
      script: 'src/main.ts',
      // Node 24 instalado con nvm, solo para este agente (better-sqlite3, googleapis y openai exigen Node >= 22).
      interpreter: '/root/.nvm/versions/node/v24.22.0/bin/node',
      node_args: '--import tsx',
      cwd: __dirname,
      instances: 1, // nunca más de una: dos instancias responderían cada correo dos veces
      exec_mode: 'fork',
      autorestart: true,
      max_restarts: 10,
      restart_delay: 5000,
      time: true,
    },
  ],
};
