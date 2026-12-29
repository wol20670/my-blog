#!/usr/bin/env ruby
#
# Check for changed posts
#
# 태그 정리처럼 글 내용과 무관한 커밋은 메시지에 [skip lastmod] 를 넣으면 수정일에 반영되지 않는다.

Jekyll::Hooks.register :posts, :post_init do |post|

  skip = '--invert-grep --fixed-strings --grep="[skip lastmod]"'
  commit_num = `git rev-list --count #{ skip } HEAD "#{ post.path }"`

  if commit_num.to_i > 1
    lastmod_date = `git log -1 #{ skip } --pretty="%ad" --date=iso "#{ post.path }"`
    post.data['last_modified_at'] = lastmod_date
  end

end
