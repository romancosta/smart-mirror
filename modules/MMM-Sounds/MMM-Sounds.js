/* MMM-Sounds — sound cues on the mirror speakers when things happen (fantasy lead changes, scores, Heat key moments).
 * Everything happens in node_helper.js; this front end shows nothing. On/off and test sounds: the phone page. */
Module.register("MMM-Sounds", {
	getDom () {
		return document.createElement("div");
	}
});
