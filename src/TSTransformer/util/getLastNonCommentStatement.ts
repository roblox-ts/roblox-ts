import luau from "@roblox-ts/luau-ast";

export function getLastNonCommentStatement(listNode?: luau.ListNode<luau.Statement>) {
	while (listNode && luau.isComment(listNode.value)) {
		listNode = listNode.prev;
	}
	return listNode;
}
