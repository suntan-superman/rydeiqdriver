require('./cleanup-orphaned-notifications').main().catch(error => { console.error(error.message); process.exitCode = 1; });
