class WordError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def translate_error(error):
    if isinstance(error, WordError):
        return error
    code = getattr(error, "hresult", None)
    if code in {-2147418111, -2147417846}:
        return WordError("WORD_BUSY", "Word 正在显示对话框或忙碌，请稍后重试。")
    if code in {-2147023174, -2147417848, -2147023170}:
        return WordError("WORD_DISCONNECTED", "Word 连接已断开，请重新列出文档。")
    return WordError("WORD_OPERATION_FAILED", "Word 操作未完成，请检查文档状态；不要自动重试修改。")
