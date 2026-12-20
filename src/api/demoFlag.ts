/** `?demo` turns the dev sample backend on (sticky), `?demo=off` turns it off. */
export const demoEnabled = () => {
	const param = new URLSearchParams(window.location.search).get("demo");
	if (param === "off") localStorage.removeItem("demo");
	else if (param !== null) localStorage.setItem("demo", "1");
	return localStorage.getItem("demo") === "1";
};
