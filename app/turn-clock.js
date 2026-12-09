// Zero keeps existing games unlimited. Limits are whole seconds, up to one day.
export function validateTurnSeconds(value = 0) {
  if (!Number.isInteger(value) || value < 0 || value > 86400) {
    throw Error('Thời gian mỗi lượt phải là số giây nguyên từ 0 đến 86400.');
  }
  return value;
}

export function timeoutMove(board, selected = -1, random = Math.random) {
  if (Number.isInteger(selected) && selected >= 0 && selected < board.length && !board[selected]) return selected;
  const empty = board.flatMap((piece, index) => piece ? [] : [index]);
  return empty.length ? empty[Math.floor(random() * empty.length)] : -1;
}

export const turnLimitText = seconds => seconds
  ? `Mỗi lượt ${seconds} giây. Hết giờ tự đặt vào ô đang chọn, hoặc ô trống ngẫu nhiên. Đồng hồ online vẫn chạy khi mất kết nối.`
  : 'Không giới hạn thời gian mỗi lượt.';
