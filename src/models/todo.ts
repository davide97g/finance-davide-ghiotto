export interface ITodo {
	label: string;
	checked: boolean;
	note?: string;
	/** Versioned URL of the item's photo; set by the server. */
	photoURL?: string;
}

export interface Todo extends ITodo {
	id: string;
}
