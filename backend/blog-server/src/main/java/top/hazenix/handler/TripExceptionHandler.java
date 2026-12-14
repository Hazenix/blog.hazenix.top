package top.hazenix.handler;

import org.springframework.beans.TypeMismatchException;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.multipart.support.MissingServletRequestPartException;
import top.hazenix.controller.admin.TripAdminController;
import top.hazenix.controller.user.TripController;
import top.hazenix.result.Result;
import top.hazenix.service.TripService.RequestException;

@Order(Ordered.HIGHEST_PRECEDENCE)
@RestControllerAdvice(assignableTypes = {TripAdminController.class, TripController.class})
public class TripExceptionHandler {
    @ExceptionHandler(RequestException.class)
    public ResponseEntity<Result<Void>> handleRequestException(RequestException error) {
        return ResponseEntity.status(error.getStatus())
                .body(Result.error(Integer.toString(error.getStatus().value()), error.getMessage()));
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, TypeMismatchException.class, MissingServletRequestPartException.class})
    public ResponseEntity<Result<Void>> handleMalformedRequest() {
        return ResponseEntity.badRequest().body(Result.error("400", "请求格式不正确"));
    }
}
