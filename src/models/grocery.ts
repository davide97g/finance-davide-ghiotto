export interface IGrocery {
	label: string;
	checked: boolean;
	note?: string;
	/** Versioned URL of the item's photo; set by the server. */
	photoURL?: string;
	category?: string;
}

export interface Grocery extends IGrocery {
	id: string;
}
