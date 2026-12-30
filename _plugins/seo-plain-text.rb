# frozen_string_literal: true

# jekyll-seo-tag 는 글의 title 과 description 을 Markdown 으로 바꾼 뒤 태그를 지운다.
# 그래서 'A | B' 는 표로, 'List<T>' 는 HTML 태그로 보고 | 와 <T> 를 없앤다. 이 두 글자만 미리 바꿔 공유 정보에 그대로 나오게 한다.
# description 이 없어서 대신 쓰는 본문 앞부분은 원래 HTML 이라 손대지 않는다.
module SeoPlainText
  ESCAPE = { '|' => '&#124;', '<' => '&lt;' }.freeze

  private

  def format_string(string)
    plain = string.is_a?(String) && [page['title'], page['description']].include?(string)
    super(plain ? string.gsub(/[|<]/, ESCAPE) : string)
  end
end

Jekyll::SeoTag::Drop.prepend(SeoPlainText)
