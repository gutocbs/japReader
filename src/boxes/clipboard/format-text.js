const formatText = (text) =>
  text.trim().replace(/[0-9]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) + 0xfee0),
  );

module.exports = { formatText };
