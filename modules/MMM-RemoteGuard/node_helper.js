const NodeHelper = require("node_helper");
const Log = require("logger");
const { middleware } = require("./lib/guard");

module.exports = NodeHelper.create({
	// Helpers start in config order, so this must be listed BEFORE MMM-Remote-Control to register its filter first.
	start () {
		this.expressApp.use(["/remote", "/post"], middleware);
		Log.log("[MMM-RemoteGuard] web-UI routes /remote and /post restricted to harmless actions");
	}
});
