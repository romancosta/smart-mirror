// pm2 process definition. `pm2 startOrRestart ecosystem.config.js` (install.sh / update.sh do this).
module.exports = {
	apps: [{
		name: "magicmirror",
		script: "./scripts/start-mirror.sh",
		interpreter: "bash",
		cwd: __dirname,
		autorestart: true,
		exp_backoff_restart_delay: 2000, // 2 s, growing if it keeps crashing — never a tight loop
		kill_timeout: 8000,
		time: true // timestamp log lines
	}]
};
