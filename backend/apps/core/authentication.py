from django.conf import settings
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError


class CookieJWTAuthentication(JWTAuthentication):
    """
    Authenticates via HttpOnly access cookie first, falling back to Authorization header.
    Strictly validates access tokens only; never accepts refresh tokens as access credentials.
    """

    def authenticate(self, request):
        raw_token = request.COOKIES.get(settings.JWT_ACCESS_COOKIE)
        if raw_token:
            try:
                validated_token = self.get_validated_token(raw_token)
                return self.get_user(validated_token), validated_token
            except (InvalidToken, TokenError) as exc:
                if self.get_header(request) is None:
                    raise InvalidToken("Given token not valid for any token type") from exc

        return super().authenticate(request)
